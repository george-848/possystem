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
  Lock,
  Mail,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import supermarketPosBackdrop from '../assets/images/supermarket_pos_warehouse_1796215878412.jpg';
import { CORP_EASE } from '../components/AnalyticsPrimitives';
import { OtpCodeInput } from '../components/OtpCodeInput';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { extractAuthErrorCode, formatAuthErrorMessage } from '../lib/authErrors';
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
    authProvider,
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
  const initialMode = searchParams.get('mode') === 'register' ? 'signup' : 'signin';

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>(initialMode);
  const [authIntent, setAuthIntent] = useState<'signin' | 'register'>(() =>
    initialMode === 'signup' ? 'register' : readAuthIntent()
  );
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
        const message = formatAuthErrorMessage(
          err,
          'Could not send email verification code.'
        );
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
        'Email verification delivery is not configured on the server yet. Contact your administrator.'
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
      const code = extractAuthErrorCode(err);
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      const message = formatAuthErrorMessage(err, 'Unable to authenticate with Google.');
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
          'Verify Your Email',
          'Owner account created. Enter the 6-digit verification code sent to your email to continue setup.'
        );
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err) {
      const message = formatAuthErrorMessage(
        err,
        'Check your credentials or use Google Sign-In.'
      );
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
        formatAuthErrorMessage(err, 'Unable to activate staff account.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const otpVerifyingRef = useRef(false);

  const verifyOtpCode = useCallback(
    async (rawCode: string) => {
      const cleanCode = rawCode.trim();
      if (cleanCode.length !== 6) {
        notify('error', 'Invalid Code', 'Enter the 6-digit code from your email.');
        return;
      }
      if (otpVerifyingRef.current) return;
      otpVerifyingRef.current = true;
      setOtpVerifying(true);
      setOtpStatusError('');
      try {
        await verifyGoogleOtp(cleanCode);
        notify(
          'success',
          authProvider === 'password' ? 'Account Verified' : 'Device Verified',
          authProvider === 'password'
            ? 'Email verification complete. This device will be remembered for 3 days.'
            : 'Google authentication verified. This device will be remembered for 3 days.'
        );
      } catch (err) {
        const message = formatAuthErrorMessage(
          err,
          'Unable to verify verification code.'
        );
        setOtpStatusError(message);
        notify('error', 'Verification Failed', message);
      } finally {
        otpVerifyingRef.current = false;
        setOtpVerifying(false);
      }
    },
    [authProvider, notify, verifyGoogleOtp]
  );

  const handleVerifyGoogleOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await verifyOtpCode(otpCode);
  };

  const selectAuthMode = (mode: 'signin' | 'signup') => {
    const nextIntent = mode === 'signup' ? 'register' : 'signin';
    setAuthMode(mode);
    setAuthIntent(nextIntent);
    writeAuthIntent(nextIntent);
    setConfirmPassword('');
    setShowConfirmPassword(false);
  };

  const panelTitle = firebaseUser
    ? googleOtpRequired
      ? authProvider === 'password'
        ? authIntent === 'register'
          ? 'Verify Owner Registration'
          : 'Verify Admin / Owner Sign-In'
        : authIntent === 'register'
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
      ? 'Create your store'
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
      ? 'Set up your business owner account with a 14-day free trial.'
      : '';

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen w-full grid grid-cols-1 lg:grid-cols-2 bg-white dark:bg-[#0B1320]">
        {/* Left Full-Bleed Editorial Retail Panel (Desktop) */}
        <div className="relative hidden lg:flex flex-col justify-between p-12 xl:p-14 bg-[#0D1624] text-white overflow-hidden">
          {!backdropFailed ? (
            <img
              src={supermarketPosBackdrop}
              alt="Modern supermarket point-of-sale checkout counters and organized retail shelves"
              referrerPolicy="no-referrer"
              onError={() => setBackdropFailed(true)}
              className="absolute inset-0 w-full h-full object-cover object-center opacity-75"
            />
          ) : (
            <svg
              className="pointer-events-none absolute inset-0 w-full h-full opacity-15 text-blue-200"
              aria-hidden="true"
            >
              <defs>
                <pattern id="login-fallback-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path d="M 40 0 L 0 0 0 40" fill="none" stroke="currentColor" strokeWidth="0.75" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#login-fallback-grid)" />
            </svg>
          )}

          {/* Deep Navy-Charcoal Editorial Scrim */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-[#0A1320]/90 via-[#0E1A2C]/58 to-[#09121F]/94"
          />

          {/* Clean Unboxed Brand Wordmark */}
          <div className="relative z-10 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-white text-[#0D1624] flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <span className="text-[17px] font-bold tracking-tight text-white whitespace-nowrap">
              SkymaxPOS
            </span>
          </div>

          {/* Bottom Editorial Headline & Unboxed Capabilities */}
          <div className="relative z-10 max-w-lg space-y-5">
            <div className="space-y-3">
              <h2 className="text-4xl xl:text-[2.65rem] font-bold leading-[1.12] tracking-tight text-white">
                Precision retail control across every branch.
              </h2>
              <p className="text-[15px] text-slate-300/90 leading-relaxed max-w-md">
                Fast checkout, shift reconciliation, stock transfers, and role-based oversight from one unified ledger.
              </p>
            </div>

            <div className="pt-5 border-t border-white/15 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium tracking-wide text-slate-200/90">
              <span>Offline POS</span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span>Branch Inventory</span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span>Role Controls</span>
            </div>
          </div>
        </div>

        {/* Right Crisp Airy Sign-In Surface */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: CORP_EASE }}
          className="relative flex flex-col justify-center min-h-screen px-6 py-10 sm:px-12 lg:px-14 bg-white dark:bg-[#0B1320] overflow-x-hidden"
        >
          {(submitting || Boolean(firebaseUser && loadingProfile)) && (
            <div
              aria-hidden="true"
              className="absolute top-0 inset-x-0 h-1 bg-[#E2E8F0] dark:bg-slate-800 overflow-hidden"
            >
              <div className="auth-progress-sweep h-full w-1/2 bg-gradient-to-r from-[#2563EB] via-[#0D9488] to-[#3B82F6]" />
            </div>
          )}

          <div className="w-full max-w-[390px] mx-auto">
            {/* Compact Unboxed Brand Header for Mobile / Tablet */}
            <div className="flex lg:hidden items-center gap-2.5 mb-8">
              <div className="w-8 h-8 rounded-lg bg-[#0D1624] dark:bg-white text-white dark:text-[#0D1624] flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </div>
              <span className="text-[16px] font-bold text-[#0F172A] dark:text-white tracking-tight">
                SkymaxPOS
              </span>
            </div>

            <div className={panelSubtitle ? 'mb-6' : 'mb-5'}>
              <h1 className="text-[28px] sm:text-[32px] font-bold text-[#0F172A] dark:text-white tracking-tight leading-tight">
                {panelTitle}
              </h1>
              {(submitting || panelSubtitle) && (
                <p className="text-sm text-[#64748B] dark:text-slate-400 mt-1.5 leading-relaxed">
                  {submitting
                    ? 'Authenticating credentials and preparing your workspace...'
                    : panelSubtitle}
                </p>
              )}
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
                      {authProvider === 'password'
                        ? authIntent === 'register'
                          ? 'We require a one-time email verification code when registering a new business owner account from an untrusted browser.'
                          : 'We require a one-time email verification code when signing in as an admin or business owner from an untrusted browser.'
                        : 'We require a one-time email code when signing in with Google from an untrusted device.'}{' '}
                      After verification, this device is remembered for{' '}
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

                <form onSubmit={(e) => void handleVerifyGoogleOtp(e)} className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="google-otp-0"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        6-Digit Verification Code
                      </label>
                      <span className="text-[11px] font-mono text-[#64748B] dark:text-slate-400">
                        {otpCode.length}/6 digits
                      </span>
                    </div>
                    <OtpCodeInput
                      value={otpCode}
                      onChange={(val) => {
                        setOtpCode(val);
                        if (otpStatusError) setOtpStatusError('');
                      }}
                      onComplete={(completedCode) => {
                        void verifyOtpCode(completedCode);
                      }}
                      autoFocus
                      disabled={otpVerifying}
                      hasError={Boolean(otpStatusError)}
                      idPrefix="google-otp"
                    />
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
              <div className="space-y-5 min-w-0">
                {hasInviteLink && (
                  <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/60 flex items-start gap-2.5">
                    <MailCheck className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-[#172033] dark:text-slate-200 leading-relaxed min-w-0 break-words">
                      Staff invitation link detected
                      {invitedEmailParam ? (
                        <>
                          {' '}
                          for <strong className="font-mono break-all">{invitedEmailParam}</strong>
                        </>
                      ) : null}
                      . Sign in using that email address below to activate your staff account.
                    </p>
                  </div>
                )}

                {/* Minimal Underline Tabs */}
                <div
                  role="tablist"
                  aria-label="Account access mode"
                  className="flex items-center gap-6 border-b border-[#E2E8F0] dark:border-slate-800"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'signin'}
                    onClick={() => selectAuthMode('signin')}
                    className={`relative pb-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-t cursor-pointer ${
                      authMode === 'signin'
                        ? 'text-[#2563EB] dark:text-blue-400 font-semibold'
                        : 'text-[#64748B] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-slate-200'
                    }`}
                  >
                    Sign In
                    {authMode === 'signin' && (
                      <motion.span
                        layoutId="loginModeUnderline"
                        transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                        className="absolute inset-x-0 -bottom-px h-[2px] bg-[#2563EB] dark:bg-blue-400 rounded-full"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'signup'}
                    onClick={() => selectAuthMode('signup')}
                    className={`relative pb-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D9488] rounded-t cursor-pointer ${
                      authMode === 'signup'
                        ? 'text-[#0D9488] dark:text-teal-400 font-semibold'
                        : 'text-[#64748B] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-slate-200'
                    }`}
                  >
                    Register Business
                    {authMode === 'signup' && (
                      <motion.span
                        layoutId="loginModeUnderline"
                        transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                        className="absolute inset-x-0 -bottom-px h-[2px] bg-[#0D9488] dark:bg-teal-400 rounded-full"
                      />
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleGoogleLogin()}
                  className="inline-flex items-center justify-center gap-2.5 w-full min-h-[44px] py-2.5 px-4 rounded-lg border border-[#CBD5E1] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-[#16243A] text-[#0F172A] dark:text-slate-100 text-sm font-medium transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] cursor-pointer"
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
                  <span className="truncate">
                    {submitting
                      ? authMode === 'signup'
                        ? 'Connecting Google Account...'
                        : 'Signing In...'
                      : authMode === 'signup'
                        ? 'Register Business with Google'
                        : 'Continue with Google'}
                  </span>
                </button>

                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-[#E2E8F0] dark:border-slate-800" />
                  <span className="shrink mx-3 text-xs text-[#64748B] dark:text-slate-500">
                    or
                  </span>
                  <div className="flex-grow border-t border-[#E2E8F0] dark:border-slate-800" />
                </div>

                <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-3.5">
                  {authMode === 'signup' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Owner Full Name
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          required
                          minLength={2}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Kwame Mensah"
                          className="w-full min-h-[40px] pl-9 pr-3.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-xl text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Work Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@company.com"
                        className="w-full min-h-[40px] pl-9 pr-3.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-xl text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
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
                      <Lock className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                        minLength={authMode === 'signup' ? 8 : undefined}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full min-h-[40px] pl-9 pr-10 py-1.5 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-xl text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white rounded-md"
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
                        <Lock className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showConfirmPassword ? 'text' : 'password'}
                          required
                          autoComplete="new-password"
                          minLength={8}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          aria-invalid={confirmPassword.length > 0 && password !== confirmPassword}
                          placeholder="Re-enter password"
                          className={`w-full min-h-[40px] pl-9 pr-10 py-1.5 text-sm bg-white dark:bg-[#0B1320] border rounded-xl text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none ${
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
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white rounded-md"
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
                    className={`inline-flex items-center justify-center gap-2 w-full min-h-[44px] py-2.5 px-4 rounded-lg text-white text-sm font-semibold shadow-xs transition-colors disabled:opacity-50 cursor-pointer ${
                      authMode === 'signup'
                        ? 'bg-[#0D9488] hover:bg-[#0F766E]'
                        : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                    }`}
                  >
                    <span className="truncate">
                      {submitting
                        ? authMode === 'signup'
                          ? 'Creating Account...'
                          : 'Signing In...'
                        : authMode === 'signup'
                          ? 'Create Business Account'
                          : 'Sign In'}
                    </span>
                    {!submitting && <ArrowRight className="w-4 h-4 shrink-0" />}
                  </button>
                </form>

                {authMode === 'signup' && (
                  <p className="text-xs text-[#64748B] dark:text-slate-400 leading-relaxed text-center">
                    You will verify your email with a 6-digit code before setting up branches.
                  </p>
                )}
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </MotionConfig>
  );
}
