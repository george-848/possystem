import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CreditCard,
  ExternalLink,
  HelpCircle,
  Loader2,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Users,
} from 'lucide-react';
import { QuotaStatusBar } from '../components/FeatureGate';
import { PageHeader, StatusBadge } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import {
  evaluatePlanChangeCompatibility,
  formatPlanProductLimit,
  getIncrementalPlanFeatures,
  getPlanAnnualSavings,
  getPlanById,
  getPlanPriceMinor,
} from '../lib/entitlements';
import { formatDateTime, formatMoney } from '../lib/money';
import { sanitizeHttpUrl } from '../lib/url';
import {
  fetchTenantBillingHistory,
  initializeSubscriptionCheckout,
  requestSubscriptionPlanChange,
  submitSupportTicket,
  verifySubscriptionPayment,
} from '../services/billingService';
import type {
  BillingCycle,
  SubscriptionPayment,
  SubscriptionPlan,
  SupportTicket,
} from '../types/pos';

export default function BillingPage() {
  const { organization, hasPermission } = useAuth();
  const {
    plans,
    subscription,
    entitlements,
    entitlementsLoading,
    featureOverrides,
    paystackConfigured: envPaystackConfigured,
  } = useEntitlements();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const canManageBilling = hasPermission('settings.manage');

  const [billingCycle, setBillingCycle] = useState<BillingCycle>(
    entitlements.billingCycle || 'monthly'
  );
  const [channel, setChannel] = useState<'mobile_money' | 'card' | 'bank_transfer'>(
    'mobile_money'
  );
  const [momoNetwork, setMomoNetwork] = useState<'mtn' | 'telecel' | 'airteltigo'>('mtn');
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [paystackReady, setPaystackReady] = useState(envPaystackConfigured);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [processingPlanId, setProcessingPlanId] = useState<string | null>(null);
  const [verifyRefInput, setVerifyRefInput] = useState('');
  const [verifyingRef, setVerifyingRef] = useState(false);
  const [pendingCheckoutUrl, setPendingCheckoutUrl] = useState<{
    url: string;
    reference: string;
    planName: string;
  } | null>(null);

  // Support ticket form
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState<
    'billing' | 'technical' | 'entitlements' | 'onboarding' | 'other'
  >('billing');
  const [ticketPriority, setTicketPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>(
    'medium'
  );
  const [ticketMessage, setTicketMessage] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!organization) return;
    setLoadingHistory(true);
    try {
      const res = await fetchTenantBillingHistory(organization.organizationId);
      setPayments(Array.isArray(res?.payments) ? res.payments : []);
      setTickets(Array.isArray(res?.tickets) ? res.tickets : []);
      setPaystackReady(Boolean(res?.paystackConfigured) || envPaystackConfigured);
    } finally {
      setLoadingHistory(false);
    }
  }, [organization, envPaystackConfigured]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Verify Paystack callback reference automatically if present in query params
  useEffect(() => {
    const ref = searchParams.get('reference') || searchParams.get('trxref');
    if (!ref || !organization || !canManageBilling) return;
    setVerifyRefInput(ref);
    setVerifyingRef(true);
    void verifySubscriptionPayment({
      organizationId: organization.organizationId,
      reference: ref,
    })
      .then((res) => {
        if (res.verified) {
          notify(
            'success',
            'Payment Verified',
            `Subscription activated on ${res.planId || 'selected plan'}.`
          );
          setSearchParams({}, { replace: true });
          void loadHistory();
        }
      })
      .catch((err) => {
        notify('error', 'Verification Pending', err instanceof Error ? err.message : 'Verify failed');
      })
      .finally(() => setVerifyingRef(false));
  }, [searchParams, organization, canManageBilling, notify, setSearchParams, loadHistory]);

  const handleSelectPlan = async (plan: SubscriptionPlan) => {
    if (!organization || !canManageBilling) return;

    const compat = evaluatePlanChangeCompatibility({
      targetPlan: plan,
      usage: entitlements.usage,
    });
    if (!compat.compatible) {
      notify('error', 'Plan Limit Exceeded', compat.warnings[0]);
      return;
    }

    setProcessingPlanId(plan.planId);
    try {
      // Tailored or zero-amount custom pricing -> create onboarding/custom quote inquiry
      if (plan.isCustomPricing && getPlanPriceMinor(plan, billingCycle) <= 0) {
        setTicketCategory('billing');
        setTicketSubject(`${plan.name} Custom Plan Inquiry — ${organization.businessName}`);
        setTicketMessage(
          `Requesting ${plan.name} custom pricing & dedicated deployment quote for ${organization.businessName} (${billingCycle}).`
        );
        notify(
          'info',
          `${plan.name} Custom Quote`,
          'Complete the sales & support inquiry below for custom enterprise provisioning.'
        );
        document.getElementById('support-inquiry-box')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      // If switching during free trial across self-serve plans or downgrading an active paid plan
      if (
        (entitlements.inTrial && !plan.isCustomPricing && getPlanPriceMinor(plan, billingCycle) > 0) ||
        (entitlements.effectiveStatus === 'active' && plan.sortOrder < entitlements.plan.sortOrder)
      ) {
        const res = await requestSubscriptionPlanChange({
          organizationId: organization.organizationId,
          targetPlanId: plan.planId,
          targetBillingCycle: billingCycle,
          immediate: false,
        });
        if (res.scheduledForPeriodEnd) {
          notify(
            'info',
            'Downgrade Scheduled',
            `${plan.name} will take effect at the end of your current billing period.`
          );
          return;
        }
        if (res.changed) {
          notify('success', 'Plan Updated', `Switched to ${plan.name} (${billingCycle}).`);
          return;
        }
      }

      // Otherwise initialize authoritative Paystack checkout (Card / Ghanaian MoMo)
      const checkout = await initializeSubscriptionCheckout({
        organizationId: organization.organizationId,
        planId: plan.planId,
        billingCycle,
        channel,
        mobileMoneyNetwork: channel === 'mobile_money' ? momoNetwork : undefined,
        callbackUrl: `${window.location.origin}/billing`,
      });

      const safeCheckoutUrl = sanitizeHttpUrl(checkout.authorizationUrl, { httpsOnly: true });
      if (!safeCheckoutUrl) {
        throw new Error('Payment provider returned an invalid checkout URL.');
      }

      setVerifyRefInput(checkout.reference);
      setPendingCheckoutUrl({
        url: safeCheckoutUrl,
        reference: checkout.reference,
        planName: plan.name,
      });
      notify(
        'success',
        'Paystack Checkout Ready',
        `Reference ${checkout.reference} created. Open the Paystack window to authorize payment.`
      );
      void loadHistory();
    } catch (err) {
      notify(
        'error',
        'Plan Action Failed',
        err instanceof Error ? err.message : 'Unable to process plan change.'
      );
    } finally {
      setProcessingPlanId(null);
    }
  };

  const handleManualVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !verifyRefInput.trim()) return;
    setVerifyingRef(true);
    try {
      const res = await verifySubscriptionPayment({
        organizationId: organization.organizationId,
        reference: verifyRefInput.trim(),
      });
      if (res.verified) {
        notify('success', 'Payment Verified', 'Subscription updated and active.');
        setPendingCheckoutUrl(null);
        void loadHistory();
      }
    } catch (err) {
      notify(
        'error',
        'Verification Failed',
        err instanceof Error ? err.message : 'Unable to verify reference.'
      );
    } finally {
      setVerifyingRef(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !ticketSubject.trim() || !ticketMessage.trim()) return;
    setSubmittingTicket(true);
    try {
      await submitSupportTicket({
        organizationId: organization.organizationId,
        tenantName: organization.businessName,
        subject: ticketSubject.trim(),
        category: ticketCategory,
        priority: ticketPriority,
        message: ticketMessage.trim(),
      });
      setTicketSubject('');
      setTicketMessage('');
      notify('success', 'Support Ticket Submitted', 'Platform support has received your request.');
      void loadHistory();
    } catch (err) {
      notify(
        'error',
        'Submission Failed',
        err instanceof Error ? err.message : 'Unable to send ticket.'
      );
    } finally {
      setSubmittingTicket(false);
    }
  };

  const safePayments = Array.isArray(payments) ? payments : [];
  const safeTickets = Array.isArray(tickets) ? tickets : [];
  const safeOverrides = Array.isArray(featureOverrides) ? featureOverrides : [];
  const activePlans = (Array.isArray(plans) ? plans : []).filter((p) => p.status !== 'archived');
  const maxAnnualSavingsPct = activePlans.reduce(
    (max, p) => (p.isCustomPricing ? max : Math.max(max, getPlanAnnualSavings(p).savingsPct)),
    0
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Plan & Billing"
        subtitle="View your plan limits and renew with MoMo or Card."
        breadcrumb="Admin / Billing"
        actions={
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800">
              <span className="text-[#64748B] dark:text-slate-400 mr-1.5">Plan:</span>
              <span className="font-bold text-[#0F172A] dark:text-white">
                {entitlements.plan.name}{' '}
                <span className="font-normal text-[#64748B] dark:text-slate-400 capitalize">
                  ({entitlements.billingCycle})
                </span>
              </span>
            </div>
            {!entitlementsLoading && (
              <StatusBadge
                tone={
                  entitlements.effectiveStatus === 'active' || entitlements.effectiveStatus === 'trial'
                    ? 'success'
                    : entitlements.effectiveStatus === 'grace_period'
                      ? 'warning'
                      : 'danger'
                }
              >
                <span className="capitalize">
                  {entitlements.effectiveStatus.replace('_', ' ')}
                  {entitlements.daysRemaining !== null && entitlements.daysRemaining > 0
                    ? ` · ${entitlements.daysRemaining}d left`
                    : ''}
                  {entitlements.inGracePeriod && entitlements.graceDaysRemaining !== null
                    ? ` · ${entitlements.graceDaysRemaining}d grace`
                    : ''}
                </span>
              </StatusBadge>
            )}
            {subscription?.pendingPlanId && (
              <StatusBadge tone="warning">
                Scheduled: {getPlanById(subscription.pendingPlanId, plans).name} at period end
              </StatusBadge>
            )}
          </div>
        }
      />

      {/* Quota Utilization Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <QuotaStatusBar resource="branches" label="Retail Branches" />
        <QuotaStatusBar resource="terminals" label="POS Counter Terminals" />
        <QuotaStatusBar resource="staff" label="Staff Accounts" />
        <QuotaStatusBar resource="products" label="Catalog SKUs" />
      </div>

      {/* Active Temporary Overrides */}
      {safeOverrides.length > 0 && (
        <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 rounded-2xl p-3.5 flex items-start gap-2.5">
          <Sparkles className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-xs text-emerald-950 dark:text-emerald-200 space-y-1">
            <p className="font-semibold">Active Platform Entitlement Overrides</p>
            {safeOverrides.map((ov) => (
              <p key={ov.overrideId}>
                • {ov.featureKey ? `Feature "${ov.featureKey}" (${ov.enabled ? 'Enabled' : 'Disabled'})` : 'Custom quota override'} — {ov.reason} (expires{' '}
                {(ov.expiresAt || '').slice(0, 10)})
              </p>
            ))}
          </div>
        </div>
      )}

      {/* Paystack Checkout Options & Verification Box */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-[#334155] dark:text-slate-300">Billing Cycle:</span>
            <div
              role="group"
              aria-label="Billing cycle"
              className="inline-flex rounded-xl border border-[#DCE4F0] dark:border-slate-700 p-0.5 bg-[#F8FAFC] dark:bg-[#0B1320]"
            >
              <button
                type="button"
                aria-pressed={billingCycle === 'monthly'}
                onClick={() => setBillingCycle('monthly')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  billingCycle === 'monthly'
                    ? 'bg-[#0F1F38] dark:bg-[#2563EB] text-white shadow-xs'
                    : 'text-[#64748B] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                aria-pressed={billingCycle === 'annual'}
                onClick={() => setBillingCycle('annual')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  billingCycle === 'annual'
                    ? 'bg-[#0F1F38] dark:bg-[#2563EB] text-white shadow-xs'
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

          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-[#334155] dark:text-slate-300">Payment Channel:</span>
            <select
              value={channel}
              onChange={(e) =>
                setChannel(e.target.value as 'mobile_money' | 'card' | 'bank_transfer')
              }
              className="px-3 py-1.5 text-xs font-medium border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="mobile_money">Ghana Mobile Money (MoMo / Telecel / AT)</option>
              <option value="card">Visa / Mastercard (Paystack)</option>
              <option value="bank_transfer">Bank Transfer</option>
            </select>
            {channel === 'mobile_money' && (
              <select
                value={momoNetwork}
                onChange={(e) => setMomoNetwork(e.target.value as 'mtn' | 'telecel' | 'airteltigo')}
                className="px-3 py-1.5 text-xs font-medium border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="mtn">MTN Mobile Money</option>
                <option value="telecel">Telecel Cash</option>
                <option value="airteltigo">AT Money</option>
              </select>
            )}
          </div>
        </div>

        {!paystackReady && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              Paystack gateway secret (`PAYSTACK_SECRET_KEY`) is not configured on this environment yet. Paid upgrades are blocked from frontend bypass; contact your Platform Admin or set server keys.
            </span>
          </div>
        )}

        {pendingCheckoutUrl && (
          <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-emerald-950 dark:text-emerald-200">
              <p className="font-bold">
                Checkout initialized for {pendingCheckoutUrl.planName} ({pendingCheckoutUrl.reference})
              </p>
              <p className="text-emerald-800 dark:text-emerald-300 mt-0.5">
                Complete authorization on Paystack, then click Verify Payment Reference below (or wait for webhook confirmation).
              </p>
            </div>
            <a
              href={pendingCheckoutUrl.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm shrink-0 transition-colors"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Authorize on Paystack
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        <form onSubmit={(e) => void handleManualVerify(e)} className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
          <input
            type="text"
            value={verifyRefInput}
            onChange={(e) => setVerifyRefInput(e.target.value)}
            placeholder="Enter Paystack payment reference to verify..."
            className="flex-1 min-w-[220px] px-3 py-2 text-xs font-mono border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
          />
          <button
            type="submit"
            disabled={verifyingRef || !verifyRefInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
          >
            {verifyingRef ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Verify Payment Reference
          </button>
        </form>
      </div>

      {/* Plan Comparison Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5 items-stretch">
        {activePlans.map((plan) => {
          const isCurrent = entitlements.plan.planId === plan.planId;
          const isPopular = plan.planId === 'professional';
          const symbol = plan.currency === 'USD' ? '$' : 'GH₵';
          const priceMinor = getPlanPriceMinor(plan, billingCycle);
          const isCustomQuote = Boolean(plan.isCustomPricing && priceMinor <= 0);
          const savings = getPlanAnnualSavings(plan);
          const compat = evaluatePlanChangeCompatibility({
            targetPlan: plan,
            usage: entitlements.usage,
          });
          const isBusy = processingPlanId === plan.planId;

          return (
            <div
              key={plan.planId}
              className={`bg-white dark:bg-[#111C2E] border rounded-2xl overflow-hidden flex flex-col justify-between transition-all ${
                isCurrent
                  ? 'border-[#2563EB] dark:border-blue-400 ring-2 ring-[#2563EB]/20 dark:ring-blue-400/25 shadow-md'
                  : isPopular
                    ? 'border-[#CBD5E1] dark:border-slate-700 shadow-sm'
                    : 'border-[#DCE4F0] dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
              }`}
            >
              <div>
                <div
                  className={`h-1.5 w-full ${
                    isCurrent
                      ? 'bg-gradient-to-r from-[#2563EB] to-[#0D9488]'
                      : isPopular
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                        : 'bg-transparent'
                  }`}
                />
                <div className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">{plan.name}</h3>
                        {isPopular && !isCurrent && (
                          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                            Popular
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5 leading-snug">
                        {plan.tagline}
                      </p>
                    </div>
                    {isCurrent && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2563EB] dark:text-blue-400 shrink-0">
                        <Check className="w-3 h-3" />
                        Current
                      </span>
                    )}
                  </div>

                  <div className="pb-3 border-b border-[#E2E8F0] dark:border-slate-800">
                    {isCustomQuote ? (
                      <p className="text-2xl font-bold text-[#0F172A] dark:text-white">
                        Custom
                        <span className="block text-[11px] font-normal text-[#64748B] dark:text-slate-400 mt-0.5">
                          Tailored enterprise quote
                        </span>
                      </p>
                    ) : (
                      <>
                        <p className="text-2xl font-bold tabular-nums text-[#0F172A] dark:text-white">
                          {formatMoney(priceMinor, symbol)}
                          <span className="text-xs font-semibold text-[#64748B] dark:text-slate-400 ml-0.5">
                            /{billingCycle === 'annual' ? 'yr' : 'mo'}
                          </span>
                        </p>
                        {billingCycle === 'annual' ? (
                          <p className="text-[11px] mt-1 tabular-nums text-[#64748B] dark:text-slate-400 leading-snug">
                            <strong className="text-[#0F172A] dark:text-slate-200">
                              {formatMoney(savings.effectiveMonthlyMinor, symbol)}/mo
                            </strong>{' '}
                            effective
                            {savings.savingsMinor > 0 && (
                              <span className="block font-semibold text-emerald-700 dark:text-emerald-400">
                                Save {formatMoney(savings.savingsMinor, symbol)}/yr ({savings.savingsPct}%)
                              </span>
                            )}
                          </p>
                        ) : (
                          <p className="text-[11px] mt-1 tabular-nums text-[#64748B] dark:text-slate-400 leading-snug">
                            or {formatMoney(plan.annualPriceMinor, symbol)}/yr
                            {savings.savingsPct > 0 && (
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                {' '}· save {savings.savingsPct}%
                              </span>
                            )}
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 text-center pb-3 border-b border-[#E2E8F0] dark:border-slate-800">
                    <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] py-1.5 px-1">
                      <Store className="w-3 h-3 mx-auto text-[#64748B] dark:text-slate-400 mb-0.5" />
                      <p className="text-[11px] font-bold tabular-nums text-[#0F172A] dark:text-white leading-none">
                        {plan.limits.maxBranches !== null ? plan.limits.maxBranches.toLocaleString() : 'Unl.'}
                      </p>
                      <p className="text-[9px] text-[#64748B] dark:text-slate-400 mt-0.5">Branch</p>
                    </div>
                    <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] py-1.5 px-1">
                      <Users className="w-3 h-3 mx-auto text-[#64748B] dark:text-slate-400 mb-0.5" />
                      <p className="text-[11px] font-bold tabular-nums text-[#0F172A] dark:text-white leading-none">
                        {plan.limits.maxStaff !== null ? plan.limits.maxStaff.toLocaleString() : 'Unl.'}
                      </p>
                      <p className="text-[9px] text-[#64748B] dark:text-slate-400 mt-0.5">Users</p>
                    </div>
                    <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] py-1.5 px-1">
                      <Monitor className="w-3 h-3 mx-auto text-[#64748B] dark:text-slate-400 mb-0.5" />
                      <p className="text-[11px] font-bold tabular-nums text-[#0F172A] dark:text-white leading-none">
                        {plan.limits.maxTerminals !== null ? plan.limits.maxTerminals.toLocaleString() : 'Unl.'}
                      </p>
                      <p className="text-[9px] text-[#64748B] dark:text-slate-400 mt-0.5">POS</p>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400 tabular-nums -mt-1.5">
                    Products: <strong className="text-[#0F172A] dark:text-slate-200">{formatPlanProductLimit(plan.limits)}</strong>
                  </p>

                  <div className="space-y-1.5">
                    {(() => {
                      const summary = getIncrementalPlanFeatures(plan, activePlans);
                      return (
                        <>
                          {summary.includedFromPlanName && (
                            <p className="text-[11px] font-bold text-[#2563EB] dark:text-blue-400">
                              All in {summary.includedFromPlanName}
                              {summary.additionalFeatures.length > 0 ? ', plus:' : ''}
                            </p>
                          )}
                          {summary.additionalFeatures.map((f) => (
                            <p key={f.key} className="text-[11px] text-[#334155] dark:text-slate-300 flex items-start gap-1.5 leading-snug">
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                              <span>{f.label}</span>
                            </p>
                          ))}
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

              <div className="px-4 pb-4 space-y-2">
                {!compat.compatible && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 rounded-lg p-2">
                    {compat.warnings[0]}
                  </p>
                )}
                <button
                  type="button"
                  disabled={!canManageBilling || isBusy || !compat.compatible}
                  onClick={() => void handleSelectPlan(plan)}
                  className={`w-full py-2 px-3 rounded-xl text-xs font-semibold shadow-xs transition-colors disabled:opacity-50 ${
                    isCurrent
                      ? 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                      : isCustomQuote
                        ? 'bg-[#0F1F38] dark:bg-slate-700 hover:bg-[#1E3352] dark:hover:bg-slate-600 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  }`}
                >
                  {isBusy
                    ? 'Processing...'
                    : isCustomQuote
                      ? 'Talk to Sales'
                      : isCurrent
                        ? 'Renew Current Plan'
                        : plan.sortOrder > entitlements.plan.sortOrder
                          ? `Upgrade to ${plan.name}`
                          : `Switch to ${plan.name}`}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Payments Ledger & Support Desk */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Payment History */}
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-sm font-semibold text-[#0F172A] dark:text-white">Subscription Payment History</h3>
            </div>
            <button
              type="button"
              onClick={() => void loadHistory()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-2.5 py-1 text-xs font-semibold text-[#334155] dark:text-slate-200"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-[#334155] dark:text-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Reference</th>
                  <th className="py-2.5 px-4 font-semibold">Plan</th>
                  <th className="py-2.5 px-4 font-semibold">Channel</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Amount</th>
                  <th className="py-2.5 px-4 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {safePayments.map((pay) => (
                  <tr key={pay.paymentId} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50 transition-colors">
                    <td className="py-2.5 px-4 font-mono text-[#0F172A] dark:text-slate-200">
                      <div>{pay.reference}</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-500">
                        {formatDateTime(pay.createdAt)}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 capitalize text-slate-700 dark:text-slate-300">
                      {getPlanById(pay.planId, plans).name} ({pay.billingCycle})
                    </td>
                    <td className="py-2.5 px-4 uppercase font-mono text-slate-700 dark:text-slate-300">
                      {pay.channel.replace('_', ' ')}
                      {pay.mobileMoneyNetwork ? ` · ${pay.mobileMoneyNetwork}` : ''}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-[#0F172A] dark:text-white">
                      {formatMoney(pay.amountMinor, 'GH₵')}
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`font-semibold capitalize ${
                          pay.status === 'succeeded'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : pay.status === 'failed'
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {pay.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {safePayments.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      No subscription payments recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Support Tickets */}
        <div
          id="support-inquiry-box"
          className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
              <h3 className="text-sm font-semibold text-[#0F172A] dark:text-white">
                Platform Support &amp; Custom Plan Requests
              </h3>
            </div>
            {entitlements.features.priority_support && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" /> Priority SLA
              </span>
            )}
          </div>

          <form onSubmit={(e) => void handleCreateTicket(e)} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                value={ticketCategory}
                onChange={(e) =>
                  setTicketCategory(
                    e.target.value as 'billing' | 'technical' | 'entitlements' | 'onboarding' | 'other'
                  )
                }
                className="px-3 py-2 text-xs border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="billing">Billing &amp; Renewals</option>
                <option value="entitlements">Plan Quotas &amp; Upgrades</option>
                <option value="technical">Technical Support</option>
                <option value="onboarding">Dedicated Deployment / Onboarding</option>
                <option value="other">Other</option>
              </select>
              <select
                value={ticketPriority}
                onChange={(e) =>
                  setTicketPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')
                }
                className="px-3 py-2 text-xs border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="low">Low Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="high">High Priority</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            <input
              type="text"
              required
              value={ticketSubject}
              onChange={(e) => setTicketSubject(e.target.value)}
              placeholder="Ticket subject..."
              className="w-full px-3 py-2 text-xs border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
            />
            <textarea
              rows={3}
              required
              value={ticketMessage}
              onChange={(e) => setTicketMessage(e.target.value)}
              placeholder="Describe your billing, quota, or deployment request..."
              className="w-full px-3 py-2 text-xs border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submittingTicket}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
              >
                {submittingTicket ? 'Submitting...' : 'Open Support Ticket'}
              </button>
            </div>
          </form>

          {safeTickets.length > 0 && (
            <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3 space-y-2 max-h-48 overflow-y-auto">
              {safeTickets.map((t) => (
                <div
                  key={t.ticketId}
                  className="p-3 bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0F172A] dark:text-white">{t.subject}</span>
                    <span className="capitalize font-semibold text-[#2563EB] dark:text-blue-400">
                      {t.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 mt-1">{t.message}</p>
                  {t.adminNotes && (
                    <p className="text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 rounded-xl p-2 mt-2">
                      <strong>Platform Reply:</strong> {t.adminNotes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
