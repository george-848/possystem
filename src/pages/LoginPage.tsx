import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion, MotionConfig } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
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
import { CORP_EASE } from '../components/AnalyticsPrimitives';
import { OtpCodeInput } from '../components/OtpCodeInput';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { extractAuthErrorCode, formatAuthErrorMessage } from '../lib/authErrors';
import { OtpApiError } from '../lib/otpAuthClient';
import { scheduleCoreRoutePrefetch } from '../lib/routePrefetch';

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

  // Quietly warm Dashboard/POS chunks while the user enters credentials (skipped on slow/save-data connections)
  useEffect(() => {
    if (firebaseUser) return;
    return scheduleCoreRoutePrefetch();
  }, [firebaseUser]);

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

  const secondaryDarkBtnClass =
    'inline-flex items-center justify-center gap-1.5 min-h-[40px] py-2 px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/12 text-slate-200 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]/60 disabled:opacity-50 whitespace-nowrap cursor-pointer';

  return (
    <MotionConfig reducedMotion="user">
      <div className="dark relative min-h-screen w-full overflow-x-hidden bg-[#070E1A] text-slate-100 flex items-center">
        {/* Subtle Architectural Dot Grid */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />

        {/* Soft Atmospheric Radial Glows (compositor-friendly gradients, no CSS blur) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: [
              'radial-gradient(640px 480px at 78% 36%, rgba(37, 99, 235, 0.22), transparent 68%)',
              'radial-gradient(520px 420px at 72% 72%, rgba(13, 148, 136, 0.18), transparent 68%)',
              'radial-gradient(480px 360px at 14% 18%, rgba(37, 99, 235, 0.08), transparent 72%)',
            ].join(', '),
          }}
        />

        {/* Main Asymmetric 2-Column Command Container */}
        <div className="relative z-10 w-full max-w-[1180px] mx-auto px-6 py-10 sm:px-10 lg:px-12 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Column: Spacious Brand Statement & Subtle Geometric Line-Art */}
          <div className="hidden lg:flex lg:col-span-6 flex-col justify-between min-h-[540px] pr-4">
            <div className="space-y-8">
              {/* Unboxed Geometric SkymaxPOS Mark + Wordmark */}
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#0D9488] flex items-center justify-center shrink-0 shadow-lg shadow-[#2563EB]/25">
                  <svg
                    viewBox="0 0 24 24"
                    className="w-5 h-5 text-white"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M4 16.5L9.5 11L13.5 14.5L20 7.5"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M15.5 7.5H20V12"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <span className="text-[19px] font-bold tracking-tight text-white whitespace-nowrap">
                  Skymax<span className="text-[#38BDF8]">POS</span>
                </span>
              </div>

              <div className="space-y-4 max-w-lg pt-4">
                <h2 className="text-[2.65rem] xl:text-[3rem] font-bold leading-[1.09] tracking-[-0.025em] text-white">
                  Built for fast registers and real-time branches.
                </h2>
                <p className="text-[15.5px] leading-relaxed text-slate-400 max-w-md">
                  Multi-branch checkout, live stock transfers, shift reconciliation, and role-based oversight inside one unified command ledger.
                </p>
              </div>
            </div>

            {/* Subtle Geometric Receipt & Chart Line-Art Accent (~12% opacity) */}
            <div className="pt-10 select-none" aria-hidden="true">
              <svg
                viewBox="0 0 420 156"
                fill="none"
                className="w-full max-w-[390px] text-slate-200 opacity-[0.14]"
              >
                {/* Stylized Receipt Frame */}
                <path
                  d="M16 144V20C16 15.5817 19.5817 12 24 12H128C132.418 12 136 15.5817 136 20V144L126 137L116 144L106 137L96 144L86 137L76 144L66 137L56 144L46 137L36 144L26 137L16 144Z"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <line x1="34" y1="36" x2="88" y2="36" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="34" y1="54" x2="118" y2="54" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeDasharray="3 4" />
                <line x1="34" y1="74" x2="96" y2="74" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="106" y1="74" x2="118" y2="74" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="34" y1="92" x2="82" y2="92" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="102" y1="92" x2="118" y2="92" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="34" y1="114" x2="118" y2="114" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />

                {/* Connector Dotted Line */}
                <path
                  d="M150 96H182"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeDasharray="3 5"
                  strokeLinecap="round"
                />

                {/* Minimal Branch Telemetry Axis & Trend Curve */}
                <line x1="196" y1="138" x2="404" y2="138" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <line x1="196" y1="32" x2="196" y2="138" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <line x1="196" y1="104" x2="404" y2="104" stroke="currentColor" strokeWidth="0.9" strokeDasharray="4 6" />
                <line x1="196" y1="70" x2="404" y2="70" stroke="currentColor" strokeWidth="0.9" strokeDasharray="4 6" />

                {/* Crisp Bar Columns */}
                <rect x="218" y="106" width="18" height="32" rx="3" stroke="currentColor" strokeWidth="1.3" />
                <rect x="256" y="88" width="18" height="50" rx="3" stroke="currentColor" strokeWidth="1.3" />
                <rect x="294" y="96" width="18" height="42" rx="3" stroke="currentColor" strokeWidth="1.3" />
                <rect x="332" y="64" width="18" height="74" rx="3" stroke="currentColor" strokeWidth="1.3" />
                <rect x="370" y="42" width="18" height="96" rx="3" stroke="currentColor" strokeWidth="1.3" />

                {/* Ascending Sync Curve */}
                <path
                  d="M227 94L265 76L303 82L341 50L379 28"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="227" cy="94" r="3.2" fill="currentColor" />
                <circle cx="265" cy="76" r="3.2" fill="currentColor" />
                <circle cx="303" cy="82" r="3.2" fill="currentColor" />
                <circle cx="341" cy="50" r="3.2" fill="currentColor" />
                <circle cx="379" cy="28" r="4" fill="currentColor" />
              </svg>
            </div>
          </div>

          {/* Right Column: Frosted Dark Slate Glass Auth Card */}
          <div className="lg:col-span-6 flex flex-col items-center lg:items-end justify-center">
            {/* Compact Unboxed Brand Header (Mobile / Tablet) */}
            <div className="flex lg:hidden items-center justify-center gap-2.5 mb-7">
              <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#2563EB] to-[#0D9488] flex items-center justify-center shrink-0 shadow-md shadow-[#2563EB]/25">
                <svg
                  viewBox="0 0 24 24"
                  className="w-4 h-4 text-white"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M4 16.5L9.5 11L13.5 14.5L20 7.5"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M15.5 7.5H20V12"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <span className="text-[17px] font-bold tracking-tight text-white whitespace-nowrap">
                Skymax<span className="text-[#38BDF8]">POS</span>
              </span>
            </div>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: CORP_EASE }}
              className="relative w-full max-w-[420px] rounded-2xl bg-[#0F1A2E]/85 backdrop-blur-md border border-white/10 shadow-2xl shadow-black/50 p-6 sm:p-8 overflow-hidden"
            >
              {(submitting || Boolean(firebaseUser && loadingProfile)) && (
                <div
                  aria-hidden="true"
                  className="absolute top-0 inset-x-0 h-[3px] bg-white/[0.06] overflow-hidden"
                >
                  <div className="auth-progress-sweep h-full w-1/2 bg-gradient-to-r from-[#2563EB] via-[#0D9488] to-[#3B82F6]" />
                </div>
              )}

              <div className={panelSubtitle ? 'mb-6' : 'mb-5'}>
                <h1 className="text-[26px] sm:text-[28px] font-bold text-white tracking-tight leading-tight">
                  {panelTitle}
                </h1>
                {(submitting || panelSubtitle) && (
                  <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
                    {submitting
                      ? 'Authenticating credentials and preparing your workspace...'
                      : panelSubtitle}
                  </p>
                )}
              </div>

              {/* Google Email OTP Verification Gate (Untrusted or >3 Days Old Device) */}
              {firebaseUser && googleOtpRequired && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-[#2563EB]/12 border border-[#3B82F6]/30 flex items-start gap-3">
                    <ShieldCheck className="w-5 h-5 text-[#60A5FA] shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-white">
                        {otpSentAtLeastOnce ? 'Check your email inbox' : 'Two-step email verification'}
                      </p>
                      <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                        {authProvider === 'password'
                          ? authIntent === 'register'
                            ? 'We require a one-time email verification code when registering a new business owner account from an untrusted browser.'
                            : 'We require a one-time email verification code when signing in as an admin or business owner from an untrusted browser.'
                          : 'We require a one-time email code when signing in with Google from an untrusted device.'}{' '}
                        After verification, this device is remembered for{' '}
                        <strong className="text-white">3 days</strong>.
                      </p>
                    </div>
                  </div>

                  {otpStatusError && (
                    <div className="p-3.5 rounded-xl bg-red-500/12 border border-red-400/30 flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      <p className="text-xs text-red-200 leading-relaxed">
                        {otpStatusError}
                      </p>
                    </div>
                  )}

                  <form onSubmit={(e) => void handleVerifyGoogleOtp(e)} className="space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="google-otp-0"
                          className="block text-xs font-semibold text-slate-200"
                        >
                          6-Digit Verification Code
                        </label>
                        <span className="text-[11px] font-mono text-slate-400">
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
                      className="inline-flex items-center justify-center gap-2 w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0D9488] hover:from-[#1D4ED8] hover:to-[#0F766E] text-white text-sm font-semibold shadow-lg shadow-[#2563EB]/20 transition-all disabled:opacity-50 whitespace-nowrap cursor-pointer"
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
                      className={`flex-1 text-xs font-semibold ${secondaryDarkBtnClass}`}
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
                        className="inline-flex items-center justify-center min-h-[40px] py-2 px-3 rounded-lg bg-[#2563EB]/15 hover:bg-[#2563EB]/25 border border-[#3B82F6]/35 text-xs font-semibold text-blue-300 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Retry Check
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void logout()}
                    className={`w-full text-xs font-medium text-slate-300 ${secondaryDarkBtnClass}`}
                  >
                    Sign Out &amp; Use Another Account
                  </button>
                </div>
              )}

              {/* Pending Staff Invitation Claim */}
              {firebaseUser && !googleOtpRequired && !googleOtpChecking && pendingInvitation && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-[#2563EB]/12 border border-[#3B82F6]/30">
                    <p className="text-sm font-semibold text-blue-200">
                      Staff Invitation Found
                    </p>
                    <p className="text-xs text-slate-200 mt-1 leading-relaxed">
                      You have been invited as <strong className="text-white">{pendingInvitation.fullName}</strong> for{' '}
                      <span className="tabular-nums text-white font-semibold">{pendingInvitation.branchIds.length}</span>{' '}
                      branch(es). Activate your account to enter the POS workspace.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleClaimInvitation()}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0D9488] hover:from-[#1D4ED8] hover:to-[#0F766E] text-white text-sm font-semibold shadow-lg shadow-[#2563EB]/20 transition-all disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {submitting ? 'Activating Account...' : 'Accept Invitation & Activate Account'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className={`w-full min-h-[42px] text-sm font-medium ${secondaryDarkBtnClass}`}
                  >
                    Switch Account
                  </button>
                </div>
              )}

              {/* Suspended Account Guard */}
              {firebaseUser && !googleOtpRequired && !googleOtpChecking && userProfile?.accountStatus === 'suspended' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-red-500/12 border border-red-400/30 flex items-start gap-3">
                    <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-red-200">
                        Account Suspended
                      </p>
                      <p className="text-xs text-red-200/90 mt-1 leading-relaxed">
                        Your account ({userProfile.email}) has been suspended by an administrator.
                        Contact Head Office to restore access.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className={`w-full min-h-[42px] text-sm font-medium ${secondaryDarkBtnClass}`}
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
                        <div className="p-4 rounded-xl bg-[#0D9488]/14 border border-teal-400/30 flex items-start gap-3">
                          <CheckCircle2 className="w-5 h-5 text-teal-400 shrink-0 mt-0.5" />
                          <div>
                            <p className="text-sm font-semibold text-white">
                              Account Ready
                            </p>
                            <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                              <strong className="text-white">{firebaseUser.email}</strong> is signed in. Proceed to configure
                              your business workspace and 14-day trial.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate('/setup')}
                          className="inline-flex items-center justify-center gap-2 w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0D9488] hover:from-[#1D4ED8] hover:to-[#0F766E] text-white text-sm font-semibold shadow-lg shadow-[#2563EB]/20 transition-all whitespace-nowrap cursor-pointer"
                        >
                          <span>Continue to Business Registration</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="p-4 rounded-xl bg-amber-500/12 border border-amber-400/30 flex items-start gap-3">
                          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                          <div>
                            <p className="text-sm font-semibold text-amber-200">
                              {hasExistingRegistration
                                ? 'Workspace Profile Needs Sync'
                                : 'Account Not Registered Yet'}
                            </p>
                            <p className="text-xs text-amber-100/85 mt-1 leading-relaxed">
                              Signed in as <strong className="text-white">{firebaseUser.email}</strong>.{' '}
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
                          className="inline-flex items-center justify-center gap-2 w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0D9488] hover:from-[#1D4ED8] hover:to-[#0F766E] text-white text-sm font-semibold shadow-lg shadow-[#2563EB]/20 transition-all whitespace-nowrap cursor-pointer"
                        >
                          <span>Continue to Business Registration</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void logout()}
                      className={`w-full min-h-[42px] text-sm font-medium ${secondaryDarkBtnClass}`}
                    >
                      Sign Out &amp; Use Another Account
                    </button>
                  </div>
                )}

              {/* Unauthenticated Sign-In / Sign-Up View */}
              {!firebaseUser && (
                <div className="space-y-5 min-w-0">
                  {hasInviteLink && (
                    <div className="p-3 rounded-xl bg-[#2563EB]/12 border border-[#3B82F6]/30 flex items-start gap-2.5">
                      <MailCheck className="w-4 h-4 text-[#60A5FA] shrink-0 mt-0.5" />
                      <p className="text-xs text-slate-200 leading-relaxed min-w-0 break-words">
                        Staff invitation link detected
                        {invitedEmailParam ? (
                          <>
                            {' '}
                            for <strong className="font-mono text-white break-all">{invitedEmailParam}</strong>
                          </>
                        ) : null}
                        . Sign in using that email address below to activate your staff account.
                      </p>
                    </div>
                  )}

                  {/* Dark Segmented Toggle */}
                  <div
                    role="tablist"
                    aria-label="Account access mode"
                    className="grid grid-cols-2 p-1 rounded-xl bg-[#08101F] border border-white/10"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authMode === 'signin'}
                      onClick={() => selectAuthMode('signin')}
                      className={`relative min-h-[38px] px-3 text-sm font-medium rounded-lg whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] cursor-pointer ${
                        authMode === 'signin'
                          ? 'text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {authMode === 'signin' && (
                        <motion.span
                          layoutId="loginModeSegment"
                          transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                          className="absolute inset-0 rounded-lg bg-[#1B2B46] border border-white/10 shadow-xs"
                        />
                      )}
                      <span className="relative z-10">Sign In</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authMode === 'signup'}
                      onClick={() => selectAuthMode('signup')}
                      className={`relative min-h-[38px] px-3 text-sm font-medium rounded-lg whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D9488] cursor-pointer ${
                        authMode === 'signup'
                          ? 'text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {authMode === 'signup' && (
                        <motion.span
                          layoutId="loginModeSegment"
                          transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                          className="absolute inset-0 rounded-lg bg-[#1B2B46] border border-white/10 shadow-xs"
                        />
                      )}
                      <span className="relative z-10">Register</span>
                    </button>
                  </div>

                  {/* Dark Translucent Google Button */}
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleGoogleLogin()}
                    className="inline-flex items-center justify-center gap-2.5 w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-white/12 bg-white/[0.05] hover:bg-white/[0.09] text-slate-100 text-sm font-medium transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] cursor-pointer"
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
                          ? 'Register with Google'
                          : 'Continue with Google'}
                    </span>
                  </button>

                  <div className="relative flex items-center">
                    <div className="flex-grow border-t border-white/10" />
                    <span className="shrink mx-3 text-xs text-slate-500">
                      or continue with email
                    </span>
                    <div className="flex-grow border-t border-white/10" />
                  </div>

                  <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-3.5">
                    {authMode === 'signup' && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                          Owner Full Name
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            required
                            minLength={2}
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="Kwame Mensah"
                            className="w-full min-h-[42px] pl-9 pr-3.5 py-2 text-sm bg-[#08101F] border border-white/12 rounded-xl text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/25"
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                        Work Email
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="owner@company.com"
                          className="w-full min-h-[42px] pl-9 pr-3.5 py-2 text-sm bg-[#08101F] border border-white/12 rounded-xl text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/25"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-xs font-semibold text-slate-200">
                          {authMode === 'signup' ? (
                            <>
                              Create Password{' '}
                              <span className="font-normal text-slate-400">
                                (min. 8 characters)
                              </span>
                            </>
                          ) : (
                            'Password'
                          )}
                        </label>
                      </div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                          minLength={authMode === 'signup' ? 8 : undefined}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full min-h-[42px] pl-9 pr-10 py-2 text-sm bg-[#08101F] border border-white/12 rounded-xl text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/25"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white rounded-md transition-colors cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {authMode === 'signup' && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                          Confirm Password
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type={showConfirmPassword ? 'text' : 'password'}
                            required
                            autoComplete="new-password"
                            minLength={8}
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            aria-invalid={confirmPassword.length > 0 && password !== confirmPassword}
                            placeholder="Re-enter password"
                            className={`w-full min-h-[42px] pl-9 pr-10 py-2 text-sm bg-[#08101F] border rounded-xl text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:ring-2 ${
                              confirmPassword.length > 0 && password !== confirmPassword
                                ? 'border-red-500 focus:border-red-500 focus:ring-red-500/25'
                                : confirmPassword.length > 0 && password === confirmPassword
                                  ? 'border-emerald-400 focus:border-emerald-400 focus:ring-emerald-400/25'
                                  : 'border-white/12 focus:border-[#3B82F6] focus:ring-[#3B82F6]/25'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowConfirmPassword((prev) => !prev)}
                            aria-label={
                              showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                            }
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white rounded-md transition-colors cursor-pointer"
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
                                ? 'text-emerald-400'
                                : 'text-red-400'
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
                      className="inline-flex items-center justify-center gap-2 w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0D9488] hover:from-[#1D4ED8] hover:to-[#0F766E] text-white text-sm font-semibold shadow-lg shadow-[#2563EB]/25 transition-all disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F1A2E] cursor-pointer"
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

                  {/* Clean Bottom Footer Links */}
                  <div className="pt-1 flex items-center justify-between text-xs text-slate-400">
                    {authMode === 'signin' ? (
                      <Link
                        to="/forgot-password"
                        className="font-medium text-[#60A5FA] hover:text-blue-300 hover:underline transition-colors"
                      >
                        Forgot password?
                      </Link>
                    ) : (
                      <span>6-digit email verification follows</span>
                    )}
                    <button
                      type="button"
                      onClick={() => selectAuthMode(authMode === 'signin' ? 'signup' : 'signin')}
                      className="text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                    >
                      {authMode === 'signin' ? 'Need an account?' : 'Have an account?'}
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
