import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Building2, CheckCircle2, LogOut, ShieldAlert } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { getIncrementalPlanFeatures } from '../lib/entitlements';
import { formatMoney } from '../lib/money';
import { registerTenantBusiness } from '../services/saasService';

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
  const [country, setCountry] = useState('Ghana');
  const [currency, setCurrency] = useState('GHS');
  const [currencySymbol, setCurrencySymbol] = useState('GH₵');
  const [timezone, setTimezone] = useState('Africa/Accra');
  const [taxRatePct, setTaxRatePct] = useState('15');
  const [taxLabel, setTaxLabel] = useState('VAT / NHIL');

  const [branchName, setBranchName] = useState('Head Office Flagship Store');
  const [branchCity, setBranchCity] = useState('Accra');
  const [branchRegion, setBranchRegion] = useState('Greater Accra');
  const [planId, setPlanId] = useState<'starter' | 'professional' | 'business' | 'enterprise'>('professional');
  const [seedStarterCategories, setSeedStarterCategories] = useState(true);
  const [submitting, setSubmitting] = useState(false);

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
      <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1320] flex items-center justify-center p-5">
        <div className="api-glass-card enterprise-modal-in rounded-xl p-7 max-w-lg w-full text-center group">
          <span className="w-12 h-12 rounded-xl bg-gradient-to-br from-rose-500 to-red-600 text-white shadow-sm shadow-rose-600/25 flex items-center justify-center mx-auto mb-3">
            <ShieldAlert className="w-6 h-6 enterprise-swing" />
          </span>
          <h2 className="text-base font-bold text-[#172033] dark:text-white">
            Business Owner Access Required
          </h2>
          <p className="text-sm text-[#64748B] dark:text-slate-400 mt-1.5">
            Only Business Owners (Super Admins) or Platform Administrators can create a new business.
          </p>
          <div className="mt-5 flex items-center justify-center gap-2.5">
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
              className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#172033] dark:text-slate-200"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const trialPlans = plans.filter(
    (p) => p.status !== 'archived' && !p.isCustomPricing
  );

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
        seedStarterCategories,
      });
      notify(
        'success',
        'Business Workspace Created',
        'Tenant workspace, 14-day trial subscription, RBAC roles, and Branch BR-001 are ready.'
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
    <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1320] py-8 px-4">
      <div className="max-w-3xl mx-auto api-glass-card enterprise-modal-in rounded-xl p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] dark:border-slate-800 pb-4 mb-6">
          <div className="group flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm shadow-blue-600/25 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5 enterprise-swing" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#172033] dark:text-white">
                Register Retail Business Workspace
              </h1>
              <p className="text-xs text-[#64748B] dark:text-slate-400">
                Signed in as{' '}
                {firebaseUser?.displayName
                  ? `${firebaseUser.displayName} (${firebaseUser.email})`
                  : firebaseUser?.email}{' '}
                · Provisions isolated tenant data, RBAC roles, POS-01, and 14-day free trial
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {userProfile && (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="api-pill-btn px-3.5 py-1.5 text-xs font-semibold text-[#172033] dark:text-slate-200"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Workspace
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="api-pill-btn px-3.5 py-1.5 text-xs font-semibold text-[#172033] dark:text-slate-200"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
          {/* Plan Selection */}
          <div>
            <label className="block text-xs font-semibold text-[#172033] dark:text-white mb-2">
              Select Starting 14-Day Free Trial Package *
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {trialPlans.map((plan) => {
                const selected = planId === plan.planId;
                const featureSummary = getIncrementalPlanFeatures(plan, trialPlans);
                return (
                  <button
                    key={plan.planId}
                    type="button"
                    onClick={() =>
                      setPlanId(plan.planId as 'starter' | 'professional' | 'business' | 'enterprise')
                    }
                    className={`text-left p-4 rounded-lg border transition-all ${
                      selected
                        ? 'border-[#2563EB] dark:border-blue-400 bg-blue-50/70 dark:bg-blue-950/50 ring-1 ring-[#2563EB]'
                        : 'border-[#E2E8F0] dark:border-slate-700/80 bg-white dark:bg-[#0B1320] hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-bold text-[#172033] dark:text-white">{plan.name}</span>
                        {plan.planId === 'professional' && (
                          <span className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-300">
                            · Most Popular
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-mono tabular-nums font-semibold text-[#2563EB] dark:text-blue-300 shrink-0">
                        {formatMoney(plan.monthlyPriceMinor, 'GH₵')}/mo after trial
                      </span>
                    </div>
                    <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1">{plan.tagline}</p>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-2 font-mono tabular-nums">
                      {plan.limits.maxBranches ?? 'Unlimited'} location
                      {plan.limits.maxBranches === 1 ? '' : 's'} · Up to{' '}
                      {plan.limits.maxStaff ?? 'Unlimited'} users · Unlimited POS &amp; products
                    </p>
                    <div className="mt-2.5 pt-2 border-t border-[#E2E8F0] dark:border-slate-800 space-y-1">
                      {featureSummary.includedFromPlanName && (
                        <p className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-300">
                          All in {featureSummary.includedFromPlanName}
                          {featureSummary.additionalFeatures.length > 0 ? ', plus:' : ''}
                        </p>
                      )}
                      {featureSummary.additionalFeatures.map((feat) => (
                        <p key={feat.key} className="text-[11px] text-[#172033] dark:text-slate-300 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3 h-3 text-[#16A34A] dark:text-emerald-400 shrink-0" />
                          <span>{feat.label}</span>
                        </p>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Business / Organization Name *
              </label>
              <input
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g., GoldCoast Retail Group Ltd"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Business Registration No.
              </label>
              <input
                type="text"
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                placeholder="CS123456789"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Official Contact Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Phone Number
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+233 30 200 0000"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Country
              </label>
              <input
                type="text"
                required
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Head Office Address
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Liberation Road, Airport Residential Area, Accra"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-5 grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Currency Code *
              </label>
              <input
                type="text"
                required
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Symbol *
              </label>
              <input
                type="text"
                required
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Default Tax (%) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="50"
                required
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Timezone *
              </label>
              <input
                type="text"
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-5 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Primary Branch Name (BR-001) *
              </label>
              <input
                type="text"
                required
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                City
              </label>
              <input
                type="text"
                value={branchCity}
                onChange={(e) => setBranchCity(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] dark:text-slate-300 mb-1">
                Region
              </label>
              <input
                type="text"
                value={branchRegion}
                onChange={(e) => setBranchRegion(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-sm text-[#172033] dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={seedStarterCategories}
              onChange={(e) => setSeedStarterCategories(e.target.checked)}
              className="rounded border-[#E2E8F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
            />
            Initialize standard retail product categories (Beverages, Groceries, Electronics, Personal Care, Household)
          </label>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? 'Creating Workspace...' : 'Create Tenant & Start 14-Day Trial'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
