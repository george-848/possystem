import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion, MotionConfig } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import supermarketPosBackdrop from '../assets/images/supermarket_pos_warehouse_1796215878412.jpg';
import { AuthWorkspaceBackdrop } from '../components/AuthWorkspaceBackdrop';
import { CORP_EASE } from '../components/AnalyticsPrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { OtpApiError } from '../lib/otpAuthClient';

const AUTH_INTENT_STORAGE_KEY = 'pos_owner_auth_intent';

function readAuthIntent(): 'signin' | 'register' {
  if (typeof window === 'undefined') return 'signin';
  try {
    return window.sessionStorage.getItem(AUTH_INTENT_STORAGE_KEY) === 'register'
      ? 'register'
      : 'signin';
  } catch {
    return 'signin';
  }
}

function writeAuthIntent(intent: 'signin' | 'register') {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(AUTH_INTENT_STORAGE_KEY, intent);
  } catch {
    // Ignore storage restrictions
  }
}

export function LoginPage() {
  const {
    firebaseUser,
    loadingProfile,
    userProfile,
    userRole,
    pendingInvitation,
    hasExistingRegistration,
    acceptPendingInvitation,
    googleOtpChecking,
    googleOtpRequired,
    googleOtpEmailConfigured,
    googleOtpMaskedEmail,
    sendGoogleOtp,
    verifyGoogleOtp,
    recheckGoogleOtpStatus,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    logout,
  } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const invitedEmailParam = (searchParams.get('email') || '').trim();
  const hasInviteLink = Boolean(searchParams.get('invite') || invitedEmailParam);

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authIntent, setAuthIntent] = useState<'signin' | 'register'>(readAuthIntent);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(invitedEmailParam);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const [otpCode, setOtpCode] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpStatusError, setOtpStatusError] = useState('');
  const [otpSentAtLeastOnce, setOtpSentAtLeastOnce] = useState(false);
  const autoSentOtpUidRef = useRef<string | null>(null);

  const isUnregisteredSignedIn = Boolean(
    firebaseUser &&
      !googleOtpChecking &&
      !googleOtpRequired &&
      !loadingProfile &&
      !pendingInvitation &&
      userProfile?.accountStatus !== 'suspended' &&
      (!userProfile || !userRole)
  );

  // Cooldown timer for Google OTP resend
  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpCooldown]);

  const dispatchGoogleOtp = useCallback(
    async (isAuto: boolean) => {
      setOtpSending(true);
      setOtpStatusError('');
      try {
        const res = await sendGoogleOtp(authIntent === 'register' ? 'signup' : 'signin');
        setOtpCooldown(res.cooldownSeconds || 60);
        setOtpSentAtLeastOnce(true);
        if (!isAuto) {
          notify(
            'success',
            'Verification Code Sent',
            `A new 6-digit code was sent to ${res.maskedEmail}.`
          );
        }
      } catch (err) {
        if (err instanceof OtpApiError && err.code === 'otp_cooldown') {
          setOtpCooldown(err.retryAfterSeconds || 60);
          setOtpSentAtLeastOnce(true);
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Could not send email verification code.';
        setOtpStatusError(message);
        if (!isAuto) {
          notify('error', 'Could Not Send Code', message);
        }
      } finally {
        setOtpSending(false);
      }
    },
    [authIntent, notify, sendGoogleOtp]
  );

  // Automatically email a 6-digit OTP once when a Google sign-in/sign-up arrives on an untrusted device
  useEffect(() => {
    if (!firebaseUser || !googleOtpRequired || googleOtpChecking) {
      if (!firebaseUser) {
        autoSentOtpUidRef.current = null;
        setOtpCode('');
        setOtpCooldown(0);
        setOtpStatusError('');
        setOtpSentAtLeastOnce(false);
      }
      return;
    }

    if (!googleOtpEmailConfigured) {
      setOtpStatusError(
        'Gmail SMTP email delivery is not configured on the server yet. Set SMTP_USER and SMTP_PASS environment variables.'
      );
      return;
    }

    if (autoSentOtpUidRef.current === firebaseUser.uid) {
      return;
    }
    autoSentOtpUidRef.current = firebaseUser.uid;
    void dispatchGoogleOtp(true);
  }, [
    dispatchGoogleOtp,
    firebaseUser,
    googleOtpChecking,
    googleOtpEmailConfigured,
    googleOtpRequired,
  ]);

  // Once a registering owner passes Google OTP and has no existing org, advance smoothly to /setup
  useEffect(() => {
    if (
      authIntent === 'register' &&
      isUnregisteredSignedIn &&
      !hasExistingRegistration
    ) {
      navigate('/setup', { replace: true });
    }
  }, [authIntent, isUnregisteredSignedIn, hasExistingRegistration, navigate]);

  const handleGoogleLogin = async () => {
    const intent = authMode === 'signup' ? 'register' : 'signin';
    setAuthIntent(intent);
    writeAuthIntent(intent);
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      let message =
        err instanceof Error ? err.message : 'Unable to authenticate with Google.';
      if (code === 'auth/popup-blocked') {
        message = 'Allow popups in your browser for this site to continue with Google.';
      } else if (code === 'auth/unauthorized-domain') {
        message = 'This domain must be added to Authorized Domains in Firebase Authentication settings.';
      } else if (code === 'auth/operation-not-allowed') {
        message = 'Google Sign-In is not enabled yet in Firebase Console -> Authentication -> Sign-in method.';
      }
      notify(
        'error',
        intent === 'register' ? 'Google Registration Failed' : 'Google Sign-In Failed',
        message
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authMode === 'signup') {
      if (password.length < 8) {
        notify('error', 'Password Too Short', 'Use a password of at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        notify(
          'error',
          'Passwords Do Not Match',
          'Enter the same password in both password fields.'
        );
        return;
      }
    }
    const intent = authMode === 'signup' ? 'register' : 'signin';
    setAuthIntent(intent);
    writeAuthIntent(intent);
    setSubmitting(true);
    try {
      if (intent === 'register') {
        await signUpWithEmail(email, password, fullName);
        notify(
          'success',
          'Account Created',
          'Your owner account is ready. Configure your business workspace below.'
        );
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      let message =
        err instanceof Error ? err.message : 'Check your credentials or use Google Sign-In.';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        message = 'Invalid work email or password. Ask your administrator if you need a reset.';
      } else if (code === 'auth/email-already-in-use') {
        message = 'An account with this email already exists. Switch to Sign In above.';
      } else if (code === 'auth/operation-not-allowed') {
        message = 'Email/Password sign-in must be enabled in Firebase Console by the project admin.';
      } else if (code === 'auth/too-many-requests') {
        message = 'Too many failed attempts. Wait a few minutes or reset your password.';
      }
      notify('error', intent === 'register' ? 'Registration Failed' : 'Sign-In Failed', message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaimInvitation = async () => {
    setSubmitting(true);
    try {
      await acceptPendingInvitation();
      notify('success', 'Account Activated', 'Your staff profile and branch permissions are active.');
    } catch (err) {
      notify(
        'error',
        'Invitation Claim Failed',
        err instanceof Error ? err.message : 'Unable to activate staff account.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyGoogleOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otpCode.trim().length !== 6) {
      notify('error', 'Invalid Code', 'Enter the 6-digit code from your email.');
      return;
    }
    setOtpVerifying(true);
    setOtpStatusError('');
    try {
      await verifyGoogleOtp(otpCode);
      notify(
        'success',
        'Device Verified',
        'Google authentication verified. This device will be remembered for 3 days.'
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to verify verification code.';
      setOtpStatusError(message);
      notify('error', 'Verification Failed', message);
    } finally {
      setOtpVerifying(false);
    }
  };

  const panelTitle = firebaseUser
    ? googleOtpRequired
      ? authIntent === 'register'
        ? 'Verify Google Registration'
        : 'Verify Your Google Sign-In'
      : pendingInvitation
        ? 'Activate Staff Workspace'
        : userProfile?.accountStatus === 'suspended'
          ? 'Account Access Restricted'
          : authIntent === 'register' && !hasExistingRegistration
            ? 'Account Ready'
            : hasExistingRegistration
              ? 'Workspace Registration Check'
              : 'No Registered Business Found'
    : authMode === 'signup'
      ? 'Create Owner Account'
      : 'Welcome back';

  const panelSubtitle = firebaseUser
    ? googleOtpRequired
      ? `Enter the 6-digit verification code sent to ${googleOtpMaskedEmail || firebaseUser.email || 'your email'}.`
      : pendingInvitation
        ? 'Confirm your branch invitation below to enter the POS console.'
        : userProfile?.accountStatus === 'suspended'
          ? 'Your organization administrator has paused access for this profile.'
          : authIntent === 'register' && !hasExistingRegistration
            ? 'Your account is ready. Continue to configure your business workspace.'
            : 'We checked our registry for this account and found no active store profile.'
    : authMode === 'signup'
      ? 'Create your owner account with email or Google, then configure your retail branches.'
      : 'Sign in to access your point of sale, stock ledger, and branch reports.';

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen bg-[#0A1526] flex items-center justify-center p-4 sm:p-6 lg:p-8 overflow-hidden">
        <AuthWorkspaceBackdrop mode={submitting || Boolean(firebaseUser && loadingProfile) ? 'preparing' : 'ambient'} />

        {/* Balanced Two-Column Enterprise Auth Frame */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: CORP_EASE }}
          className="relative z-10 w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 items-stretch rounded-2xl overflow-hidden bg-white dark:bg-[#111C2E] border border-[#1E3352]/80 shadow-2xl"
        >
          {/* Left Navy Retail Showcase (Desktop) */}
          <div className="relative hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between p-9 bg-[#14243A] text-white overflow-hidden">
            {!backdropFailed ? (
              <img
                src={supermarketPosBackdrop}
                alt="Supermarket point-of-sale checkout counters, retail shelves, and wholesale warehouse aisles"
                referrerPolicy="no-referrer"
                onError={() => setBackdropFailed(true)}
                className="absolute inset-0 w-full h-full object-cover object-center opacity-70"
              />
            ) : (
              <svg
                className="pointer-events-none absolute inset-0 w-full h-full opacity-15 text-blue-200"
                aria-hidden="true"
              >
                <defs>
                  <pattern id="login-fallback-grid" width="36" height="36" patternUnits="userSpaceOnUse">
                    <path d="M 36 0 L 0 0 0 36" fill="none" stroke="currentColor" strokeWidth="0.75" />
                  </pattern>
                </defs>
                <rect width="100%" height="100%" fill="url(#login-fallback-grid)" />
              </svg>
            )}

            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-b from-[#14243A]/68 via-[#14243A]/32 to-[#14243A]/88"
            />

            {/* Top Brand Lockup */}
            <div className="relative z-10 flex items-center">
              <div className="group inline-flex items-center gap-3 px-3.5 py-2 rounded-xl bg-[#1E3352]/85 border border-white/15">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm shadow-blue-600/30 flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4 enterprise-swing" />
                </div>
                <span className="text-sm font-bold tracking-wide text-white whitespace-nowrap">
                  SkymaxPOS
                </span>
              </div>
            </div>

            {/* Bottom Editorial Narrative & Operational Pillars */}
            <div className="relative z-10 space-y-5 pt-16">
              <div className="space-y-3 max-w-lg">
                <span className="inline-flex items-center px-3 py-1 rounded-md bg-[#1E3352] border border-white/15 text-[11px] font-semibold tracking-wide text-blue-200">
                  Enterprise Multi-Branch Retail · Inventory &amp; Finance
                </span>
                <h2 className="text-3xl xl:text-[2.1rem] font-bold leading-[1.16] tracking-tight text-white">
                  Precision retail control across every register and branch.
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed max-w-md">
                  Run high-speed checkout, reconcile cash shifts with shift expenses, track
                  inter-branch stock transfers, and enforce supervisor approval limits from one
                  unified ledger.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-5 pt-5 border-t border-white/15">
                <div>
                  <p className="text-xs font-semibold text-white">Offline-Ready POS</p>
                  <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">
                    Barcode, wholesale tiers &amp; split tenders
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-white">Branch Stock Control</p>
                  <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">
                    Cycle counts, batches &amp; PO receiving
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-white">Role Governance</p>
                  <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">
                    PIN overrides &amp; audit trail
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Right Crisp Authentication Panel */}
          <div className="relative lg:col-span-6 xl:col-span-5 bg-white dark:bg-[#111C2E] p-6 sm:p-8 flex flex-col justify-center overflow-hidden">
            {(submitting || Boolean(firebaseUser && loadingProfile)) && (
              <div
                aria-hidden="true"
                className="absolute top-0 inset-x-0 h-1 bg-[#E2E8F0] dark:bg-slate-800 overflow-hidden"
              >
                <div className="auth-progress-sweep h-full w-1/2 bg-gradient-to-r from-[#2563EB] via-[#0D9488] to-[#3B82F6]" />
              </div>
            )}
            {/* Compact Brand Header for Mobile / Tablet */}
            <div className="group flex lg:hidden items-center gap-3 pb-4 mb-5 border-b border-[#E2E8F0] dark:border-slate-800">
              <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm shadow-blue-600/25 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4 enterprise-swing" />
              </div>
              <div>
                <p className="text-sm font-bold text-[#172033] dark:text-white tracking-wide">
                  SkymaxPOS
                </p>
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  Multi-Branch Retail &amp; Inventory
                </p>
              </div>
            </div>

            <div className="mb-5">
              <h1 className="text-2xl font-bold text-[#172033] dark:text-white tracking-tight">
                {panelTitle}
              </h1>
              <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 leading-relaxed">
                {submitting
                  ? 'Authenticating credentials and preparing your workspace...'
                  : panelSubtitle}
              </p>
            </div>

            {/* Google Email OTP Verification Gate (Untrusted or >3 Days Old Device) */}
            {firebaseUser && googleOtpRequired && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/60 flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-[#172033] dark:text-white">
                      {otpSentAtLeastOnce ? 'Check your email inbox' : 'Two-step email verification'}
                    </p>
                    <p className="text-xs text-[#475569] dark:text-slate-300 mt-1 leading-relaxed">
                      We require a one-time email code when signing in with Google from an untrusted
                      device. After verification, this device is remembered for{' '}
                      <strong className="text-[#172033] dark:text-white">3 days</strong>.
                    </p>
                  </div>
                </div>

                {otpStatusError && (
                  <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-[#DC2626] dark:text-red-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-red-800 dark:text-red-200 leading-relaxed">
                      {otpStatusError}
                    </p>
                  </div>
                )}

                <form onSubmit={(e) => void handleVerifyGoogleOtp(e)} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      6-Digit Verification Code
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        required
                        autoFocus
                        value={otpCode}
                        onChange={(e) =>
                          setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                        }
                        placeholder="000000"
                        className="w-full min-h-[46px] pl-10 pr-4 py-2 text-lg font-mono font-bold tracking-[0.35em] bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-xl text-[#172033] dark:text-slate-100 placeholder:text-slate-400 placeholder:tracking-[0.25em] focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={otpVerifying || otpCode.length !== 6}
                    className="inline-flex items-center justify-center gap-2 w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-xs transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    <span>
                      {otpVerifying ? 'Verifying Code...' : 'Verify & Trust Device for 3 Days'}
                    </span>
                    {!otpVerifying && <ArrowRight className="w-4 h-4" />}
                  </button>
                </form>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={otpSending || otpCooldown > 0}
                    onClick={() => void dispatchGoogleOtp(false)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[40px] py-2 px-3 api-pill-btn text-xs font-semibold text-[#172033] dark:text-slate-200 disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${otpSending ? 'animate-spin' : ''}`} />
                    <span>
                      {otpSending
                        ? 'Sending...'
                        : otpCooldown > 0
                          ? `Resend in ${otpCooldown}s`
                          : 'Resend Code'}
                    </span>
                  </button>
                  {!googleOtpEmailConfigured && (
                    <button
                      type="button"
                      onClick={() => void recheckGoogleOtpStatus()}
                      className="inline-flex items-center justify-center min-h-[40px] py-2 px-3 api-pill-btn text-xs font-semibold text-[#2563EB] dark:text-blue-300 whitespace-nowrap"
                    >
                      Retry Check
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void logout()}
                  className="w-full min-h-[40px] py-2 px-4 api-pill-btn text-xs font-medium text-[#64748B] dark:text-slate-300 whitespace-nowrap"
                >
                  Sign Out &amp; Use Another Account
                </button>
              </div>
            )}

            {/* Pending Staff Invitation Claim */}
            {firebaseUser && !googleOtpRequired && !googleOtpChecking && pendingInvitation && (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/60">
                  <p className="text-sm font-semibold text-[#2563EB] dark:text-blue-200">
                    Staff Invitation Found
                  </p>
                  <p className="text-xs text-[#172033] dark:text-slate-200 mt-1 leading-relaxed">
                    You have been invited as <strong>{pendingInvitation.fullName}</strong> for{' '}
                    <span className="tabular-nums">{pendingInvitation.branchIds.length}</span>{' '}
                    branch(es). Activate your account to enter the POS workspace.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleClaimInvitation()}
                  className="w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-xs transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {submitting ? 'Activating Account...' : 'Accept Invitation & Activate Account'}
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="w-full min-h-[42px] py-2.5 px-4 api-pill-btn text-sm font-medium text-[#172033] dark:text-slate-200 whitespace-nowrap"
                >
                  Switch Account
                </button>
              </div>
            )}

            {/* Suspended Account Guard */}
            {firebaseUser && !googleOtpRequired && !googleOtpChecking && userProfile?.accountStatus === 'suspended' && (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-[#DC2626] dark:text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-red-900 dark:text-red-200">
                      Account Suspended
                    </p>
                    <p className="text-xs text-red-800 dark:text-red-300 mt-1 leading-relaxed">
                      Your account ({userProfile.email}) has been suspended by an administrator.
                      Contact Head Office to restore access.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="w-full min-h-[42px] py-2.5 px-4 api-pill-btn text-sm font-medium text-[#172033] dark:text-slate-200 whitespace-nowrap"
                >
                  Sign Out
                </button>
              </div>
            )}

            {/* Signed-In User Without Active Workspace Profile */}
            {firebaseUser &&
              !googleOtpRequired &&
              !googleOtpChecking &&
              !pendingInvitation &&
              userProfile?.accountStatus !== 'suspended' &&
              (!userProfile || !userRole) && (
                <div className="space-y-4">
                  {authIntent === 'register' && !hasExistingRegistration ? (
                    <>
                      <div className="p-4 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/60 flex items-start gap-3">
                        <CheckCircle2 className="w-5 h-5 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-sm font-semibold text-[#172033] dark:text-white">
                            Account Ready
                          </p>
                          <p className="text-xs text-[#64748B] dark:text-slate-200 mt-1 leading-relaxed">
                            <strong className="text-[#172033] dark:text-white">{firebaseUser.email}</strong> is signed in. Proceed to configure
                            your business workspace and 14-day trial.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate('/setup')}
                        className="inline-flex items-center justify-center gap-2 w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-xs transition-colors whitespace-nowrap"
                      >
                        <span>Continue to Business Registration</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-start gap-3">
                        <ShieldAlert className="w-5 h-5 text-[#F59E0B] dark:text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-sm font-semibold text-[#172033] dark:text-amber-200">
                            {hasExistingRegistration
                              ? 'Workspace Profile Needs Sync'
                              : 'Account Not Registered Yet'}
                          </p>
                          <p className="text-xs text-[#64748B] dark:text-amber-300 mt-1 leading-relaxed">
                            Signed in as <strong className="text-[#172033] dark:text-white">{firebaseUser.email}</strong>.{' '}
                            {hasExistingRegistration
                              ? 'An organization record exists for this account, but your active branch user profile could not be loaded.'
                              : 'No business owner or invited staff account is registered with this account yet. You can register a new business workspace or sign out.'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAuthIntent('register');
                          writeAuthIntent('register');
                          navigate('/setup');
                        }}
                        className="inline-flex items-center justify-center gap-2 w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-xs transition-colors whitespace-nowrap"
                      >
                        <span>Continue to Business Registration</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="w-full min-h-[42px] py-2.5 px-4 api-pill-btn text-sm font-medium text-[#172033] dark:text-slate-200 whitespace-nowrap"
                  >
                    Sign Out &amp; Use Another Account
                  </button>
                </div>
              )}

            {/* Unauthenticated Sign-In / Sign-Up View */}
            {!firebaseUser && (
              <div className="space-y-4">
                {hasInviteLink && (
                  <div className="p-3.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/60 flex items-start gap-2.5">
                    <MailCheck className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-[#172033] dark:text-slate-200 leading-relaxed">
                      Staff invitation link detected
                      {invitedEmailParam ? (
                        <>
                          {' '}
                          for <strong className="font-mono">{invitedEmailParam}</strong>
                        </>
                      ) : null}
                      . Sign in using that email address below to activate your staff account.
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1 p-1 bg-[#F5F7FB] dark:bg-[#0B1320] rounded-lg text-xs font-medium border border-[#E2E8F0] dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signin');
                      setAuthIntent('signin');
                      writeAuthIntent('signin');
                      setConfirmPassword('');
                      setShowConfirmPassword(false);
                    }}
                    className={`py-2 px-3 rounded-md transition-colors whitespace-nowrap ${
                      authMode === 'signin'
                        ? 'bg-white dark:bg-[#1E3352] text-[#2563EB] dark:text-white shadow-xs font-semibold'
                        : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signup');
                      setAuthIntent('register');
                      writeAuthIntent('register');
                      setConfirmPassword('');
                      setShowConfirmPassword(false);
                    }}
                    className={`py-2 px-3 rounded-md transition-colors whitespace-nowrap ${
                      authMode === 'signup'
                        ? 'bg-white dark:bg-[#1E3352] text-[#2563EB] dark:text-white shadow-xs font-semibold'
                        : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
                    }`}
                  >
                    Register Business
                  </button>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleGoogleLogin()}
                  className="w-full min-h-[42px] py-2.5 px-4 api-pill-btn text-[#172033] dark:text-slate-200 text-sm font-semibold disabled:opacity-50 whitespace-nowrap"
                >
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    className="w-4 h-4 shrink-0"
                    aria-hidden="true"
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                  <span>
                    {submitting
                      ? authMode === 'signup'
                        ? 'Connecting Google Account...'
                        : 'Signing In...'
                      : authMode === 'signup'
                        ? 'Register Business with Google'
                        : 'Continue with Google'}
                  </span>
                </button>

                <div className="relative flex items-center py-0.5">
                  <div className="flex-grow border-t border-[#E2E8F0] dark:border-slate-700/80" />
                  <span className="shrink mx-3 text-xs font-medium text-[#64748B] dark:text-slate-400">
                    {authMode === 'signup' ? 'Or register with email' : 'Or sign in with email'}
                  </span>
                  <div className="flex-grow border-t border-[#E2E8F0] dark:border-slate-700/80" />
                </div>

                <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-3">
                  {authMode === 'signup' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Owner Full Name
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          required
                          minLength={2}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Kwame Mensah"
                          className="w-full min-h-[42px] pl-10 pr-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-xl text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Work Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@company.com"
                        className="w-full min-h-[42px] pl-10 pr-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-xl text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {authMode === 'signup' ? (
                          <>
                            Create Password{' '}
                            <span className="font-normal text-[#64748B] dark:text-slate-400">
                              (min. 8 characters)
                            </span>
                          </>
                        ) : (
                          'Password'
                        )}
                      </label>
                      {authMode === 'signin' && (
                        <Link
                          to="/forgot-password"
                          className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap"
                        >
                          Forgot password?
                        </Link>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                        minLength={authMode === 'signup' ? 8 : undefined}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full min-h-[42px] pl-10 pr-10 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-xl text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white rounded-md"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {authMode === 'signup' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Confirm Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showConfirmPassword ? 'text' : 'password'}
                          required
                          autoComplete="new-password"
                          minLength={8}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          aria-invalid={confirmPassword.length > 0 && password !== confirmPassword}
                          placeholder="Re-enter password"
                          className={`w-full min-h-[42px] pl-10 pr-10 py-2 text-sm bg-white dark:bg-[#0B1320] border rounded-xl text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none ${
                            confirmPassword.length > 0 && password !== confirmPassword
                              ? 'border-[#DC2626] dark:border-red-500 focus:border-[#DC2626]'
                              : confirmPassword.length > 0 && password === confirmPassword
                                ? 'border-[#16A34A] dark:border-emerald-400 focus:border-[#16A34A]'
                                : 'border-[#E2E8F0] dark:border-slate-700 focus:border-[#2563EB]'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword((prev) => !prev)}
                          aria-label={
                            showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                          }
                          className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white rounded-md"
                        >
                          {showConfirmPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      {confirmPassword.length > 0 && (
                        <p
                          className={`mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium ${
                            password === confirmPassword
                              ? 'text-[#16A34A] dark:text-emerald-400'
                              : 'text-[#DC2626] dark:text-red-400'
                          }`}
                        >
                          {password === confirmPassword ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Passwords match</span>
                            </>
                          ) : (
                            <>
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>Passwords do not match</span>
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center justify-center gap-2 w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-xs transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    <span>
                      {submitting
                        ? authMode === 'signup'
                          ? 'Creating Account...'
                          : 'Signing In...'
                        : authMode === 'signup'
                          ? 'Create Owner Account'
                          : 'Sign In to Workspace'}
                    </span>
                    {!submitting && <ArrowRight className="w-4 h-4" />}
                  </button>
                </form>

                <p className="text-[11px] text-[#64748B] dark:text-slate-400 leading-relaxed pt-1">
                  Invited staff sign in with their invited email to join an existing branch. New
                  retail owners can launch a separate workspace with a 14-day free trial.
                </p>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </MotionConfig>
  );
}
