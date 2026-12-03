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
    googleRegistrationVerified,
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
  const needsOwnerAccountVerification = Boolean(
    !userProfile && !pendingInvitation && !googleRegistrationVerified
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
  const [planId, setPlanId] = useState<'starter' | 'professional' | 'business' | 'enterprise'>('starter');
  const [seedStarterCategories, setSeedStarterCategories] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (needsOwnerAccountVerification) {
      navigate('/login', { replace: true });
    }
  }, [needsOwnerAccountVerification, navigate]);

  if (needsOwnerAccountVerification) {
    return null;
  }

  if (isBlockedExistingStaff) {
    return (
      <div className="min-h-screen bg-[#f3f4f6] dark:bg-[#121a2d] flex items-center justify-center p-6">
        <div className="bg-white dark:bg-[#182544] border border-[#e2e8f0] dark:border-[#304667] rounded-xl p-8 max-w-lg w-full text-center shadow-[0_6px_16px_rgba(31,60,93,0.05)] dark:shadow-none">
          <ShieldAlert className="w-10 h-10 text-[#ea4d4d] mx-auto mb-3" />
          <h2 className="text-base font-bold text-[#283c50] dark:text-[#e7eaf3] font-display">
            Business Owner Access Required
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
            Only Business Owners (Super Admins) or Platform Administrators can create a new business.
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            {userProfile && (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Workspace
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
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
    <div className="min-h-screen bg-[#f3f4f6] dark:bg-[#121a2d] py-10 px-4">
      <div className="max-w-3xl mx-auto bg-white dark:bg-[#182544] border border-[#e2e8f0] dark:border-[#304667] rounded-xl p-6 sm:p-8 shadow-[0_6px_16px_rgba(31,60,93,0.05)] dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e5e7eb] dark:border-[#304667] pb-5 mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-[#2d6cdf] to-[#5fa8ff] text-white flex items-center justify-center shadow-[0_6px_14px_rgba(45,108,223,0.3)]">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#283c50] dark:text-[#e7eaf3] font-display">
                Register Retail Business Workspace
              </h1>
              <p className="text-xs text-slate-500 dark:text-[#aebbd0]">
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Workspace
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
          {/* Plan Selection */}
          <div>
            <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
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
                    className={`text-left p-4 rounded-lg border transition-colors ${
                      selected
                        ? 'border-[#3454d1] dark:border-[#7f9cff] bg-[#ebeefa]/60 dark:bg-[#3454d1]/15'
                        : 'border-[#e2e8f0] dark:border-[#304667] bg-white dark:bg-[#10193a] hover:bg-[#f8fafc] dark:hover:bg-[#202f50]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{plan.name}</span>
                        {plan.planId === 'professional' && (
                          <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-400">
                            · Most Popular
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                        {formatMoney(plan.monthlyPriceMinor, 'GH₵')}/mo after trial
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{plan.tagline}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 font-mono tabular-nums">
                      {plan.limits.maxBranches ?? 'Unlimited'} location
                      {plan.limits.maxBranches === 1 ? '' : 's'} · Up to{' '}
                      {plan.limits.maxStaff ?? 'Unlimited'} users · Unlimited POS &amp; products
                    </p>
                    <div className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1">
                      {featureSummary.includedFromPlanName && (
                        <p className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-400">
                          All in {featureSummary.includedFromPlanName}
                          {featureSummary.additionalFeatures.length > 0 ? ', plus:' : ''}
                        </p>
                      )}
                      {featureSummary.additionalFeatures.map((feat) => (
                        <p key={feat.key} className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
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
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Business / Organization Name *
              </label>
              <input
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g., GoldCoast Retail Group Ltd"
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Business Registration No.
              </label>
              <input
                type="text"
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                placeholder="CS123456789"
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Official Contact Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Phone Number
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+233 30 200 0000"
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Country
              </label>
              <input
                type="text"
                required
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Head Office Address
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Liberation Road, Airport Residential Area, Accra"
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-5 grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Currency Code *
              </label>
              <input
                type="text"
                required
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Symbol *
              </label>
              <input
                type="text"
                required
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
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
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Timezone *
              </label>
              <input
                type="text"
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-5 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Primary Branch Name (BR-001) *
              </label>
              <input
                type="text"
                required
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                City
              </label>
              <input
                type="text"
                value={branchCity}
                onChange={(e) => setBranchCity(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Region
              </label>
              <input
                type="text"
                value={branchRegion}
                onChange={(e) => setBranchRegion(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={seedStarterCategories}
              onChange={(e) => setSeedStarterCategories(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-indigo-600 accent-indigo-600 focus:ring-indigo-500"
            />
            Initialize standard retail product categories (Beverages, Groceries, Electronics, Personal Care, Household)
          </label>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50"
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
