import React, { useEffect, useRef, useState } from 'react';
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
  User,
} from 'lucide-react';
import supermarketPosBackdrop from '../assets/images/supermarket_pos_warehouse_1796215878412.jpg';
import { CORP_EASE } from '../components/AnalyticsPrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';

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
    isEmailVerified,
    acceptPendingInvitation,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendVerificationEmailForCurrentUser,
    refreshEmailVerification,
    applyEmailVerificationCode,
    logout,
  } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const invitedEmailParam = (searchParams.get('email') || '').trim();
  const hasInviteLink = Boolean(searchParams.get('invite') || invitedEmailParam);
  const actionMode = searchParams.get('mode') || '';
  const actionOobCode = searchParams.get('oobCode') || '';
  const verifiedParam = searchParams.get('verified') === '1';

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authIntent, setAuthIntent] = useState<'signin' | 'register'>(readAuthIntent);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(invitedEmailParam);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const [verifyingActionCode, setVerifyingActionCode] = useState(false);
  const [emailLinkConfirmedBanner, setEmailLinkConfirmedBanner] = useState(false);
  const [emailLinkError, setEmailLinkError] = useState<string | null>(null);
  const [verificationDispatched, setVerificationDispatched] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const handledOobCodeRef = useRef<string | null>(null);
  const handledVerifiedRef = useRef(false);

  const isUnregisteredSignedIn = Boolean(
    firebaseUser &&
      isEmailVerified &&
      !loadingProfile &&
      !pendingInvitation &&
      userProfile?.accountStatus !== 'suspended' &&
      (!userProfile || !userRole)
  );

  // Handle Firebase Authentication email action link (?mode=verifyEmail&oobCode=...)
  useEffect(() => {
    if (actionMode !== 'verifyEmail' || !actionOobCode) return;
    if (handledOobCodeRef.current === actionOobCode) return;
    handledOobCodeRef.current = actionOobCode;

    let active = true;
    setVerifyingActionCode(true);
    setEmailLinkError(null);

    void applyEmailVerificationCode(actionOobCode)
      .then(() => {
        if (!active) return;
        setEmailLinkConfirmedBanner(true);
        notify(
          'success',
          'Email Verified',
          'Your email address has been confirmed via your verification link.'
        );
        navigate('/login', { replace: true });
      })
      .catch((err) => {
        if (!active) return;
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        const message =
          code === 'auth/expired-action-code' || code === 'auth/invalid-action-code'
            ? 'This verification link has expired or was already used. Sign in below to check your status or request a fresh link.'
            : err instanceof Error
              ? err.message
              : 'Unable to verify email link.';
        setEmailLinkError(message);
        notify('error', 'Verification Link Issue', message);
        navigate('/login', { replace: true });
      })
      .finally(() => {
        if (active) setVerifyingActionCode(false);
      });

    return () => {
      active = false;
    };
  }, [actionMode, actionOobCode, applyEmailVerificationCode, navigate, notify]);

  // Handle redirect return (?verified=1) from Firebase's default Templates action handler
  useEffect(() => {
    if (!verifiedParam) return;
    if (handledVerifiedRef.current) return;
    handledVerifiedRef.current = true;

    if (!firebaseUser) {
      setEmailLinkConfirmedBanner(true);
      navigate('/login', { replace: true });
      return;
    }

    void refreshEmailVerification()
      .then((verified) => {
        if (verified) {
          notify(
            'success',
            'Email Verified',
            'Your email is confirmed. Continuing registration.'
          );
        }
      })
      .finally(() => {
        navigate('/login', { replace: true });
      });
  }, [verifiedParam, firebaseUser, refreshEmailVerification, navigate, notify]);

  // Automatically check verification when user returns from clicking inbox link
  useEffect(() => {
    if (!firebaseUser || isEmailVerified) return;

    let checking = false;
    const poll = () => {
      if (checking || document.visibilityState === 'hidden') return;
      checking = true;
      void refreshEmailVerification()
        .then((verified) => {
          if (verified) {
            notify(
              'success',
              'Email Verified',
              'Your email address has been verified.'
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          checking = false;
        });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        poll();
      }
    };

    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(poll, 4500);

    return () => {
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [firebaseUser, isEmailVerified, refreshEmailVerification, notify]);

  // Resend cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  // Reset local verification dispatch state on sign out
  useEffect(() => {
    if (!firebaseUser) {
      setVerificationDispatched(false);
      setResendCooldown(0);
    }
  }, [firebaseUser]);

  // Once a registering owner has a verified email & no existing org, advance smoothly to /setup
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
    setEmailLinkError(null);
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
    setEmailLinkError(null);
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
        const result = await signUpWithEmail(email, password, fullName);
        if (result.verificationEmailSent) {
          setVerificationDispatched(true);
          setResendCooldown(60);
          notify(
            'success',
            'Verification Email Sent',
            `Open the link sent to ${email.trim()} to verify your account and confirm registration.`
          );
        } else {
          setVerificationDispatched(false);
          notify(
            'error',
            'Account Created — Email Send Issue',
            result.verificationError ||
              'Click Resend Verification Email below to receive your verification link.'
          );
        }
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

  const handleCheckVerificationStatus = async () => {
    setCheckingVerification(true);
    try {
      const verified = await refreshEmailVerification();
      if (verified) {
        notify(
          'success',
          'Email Verified',
          'Your email has been confirmed.'
        );
        if (authIntent === 'register' && !userProfile && !pendingInvitation) {
          navigate('/setup', { replace: true });
        }
      } else {
        notify(
          'error',
          'Not Verified Yet',
          `Open the verification link in ${firebaseUser?.email || 'your email inbox'} first, then confirm.`
        );
      }
    } catch (err) {
      notify(
        'error',
        'Verification Check Failed',
        err instanceof Error ? err.message : 'Unable to refresh verification status.'
      );
    } finally {
      setCheckingVerification(false);
    }
  };

  const handleResendVerificationEmail = async () => {
    if (resendCooldown > 0) return;
    setSubmitting(true);
    try {
      await sendVerificationEmailForCurrentUser();
      setVerificationDispatched(true);
      setResendCooldown(60);
      notify(
        'success',
        'Verification Link Sent',
        `Check ${firebaseUser?.email || 'your inbox'} (and spam folder) for the verification link.`
      );
    } catch (err) {
      notify(
        'error',
        'Could Not Send Email',
        err instanceof Error ? err.message : 'Unable to dispatch verification email right now.'
      );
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

  const panelTitle = firebaseUser
    ? !isEmailVerified
      ? 'Verify Your Email Address'
      : pendingInvitation
        ? 'Activate Staff Workspace'
        : userProfile?.accountStatus === 'suspended'
          ? 'Account Access Restricted'
          : authIntent === 'register' && !hasExistingRegistration
            ? 'Email Verified'
            : hasExistingRegistration
              ? 'Workspace Registration Check'
              : 'No Registered Business Found'
    : authMode === 'signup'
      ? 'Create Owner Account'
      : 'Welcome back';

  const panelSubtitle = firebaseUser
    ? !isEmailVerified
      ? 'Open the verification link sent to your email inbox to confirm your registration.'
      : pendingInvitation
        ? 'Verify your branch invitation below to enter the POS console.'
        : userProfile?.accountStatus === 'suspended'
          ? 'Your organization administrator has paused access for this profile.'
          : authIntent === 'register' && !hasExistingRegistration
            ? 'Your email address is verified. Continue to configure your business workspace.'
            : 'We checked our registry for this account and found no active store profile.'
    : authMode === 'signup'
      ? 'Register with email verification or Google, then configure your retail branches.'
      : 'Sign in to access your point of sale, stock ledger, and branch reports.';

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen bg-[#121a2d] flex items-center justify-center p-4 sm:p-6 lg:p-10 overflow-hidden">
        {/* Ambient Full-Bleed Architectural Backdrop + Measured Scrim */}
        {!backdropFailed && (
          <img
            src={supermarketPosBackdrop}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-105 blur-[2px] opacity-30"
          />
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(52,84,209,0.28),transparent_50%),radial-gradient(ellipse_at_bottom_right,rgba(23,198,102,0.14),transparent_52%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#0c1324]/95 via-[#10193a]/82 to-[#121a2d]/92"
        />

        {/* Balanced Two-Column Enterprise Auth Frame */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: CORP_EASE }}
          className="relative z-10 w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 items-stretch rounded-2xl overflow-hidden border border-white/12 dark:border-[#304667] bg-white dark:bg-[#182544] shadow-[0_28px_80px_rgba(2,6,23,0.65)]"
        >
          {/* Left Editorial Retail Showcase (Desktop) */}
          <div className="relative hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between p-10 bg-[#0f172a] text-white overflow-hidden">
            {!backdropFailed ? (
              <img
                src={supermarketPosBackdrop}
                alt="Supermarket point-of-sale checkout counters, retail shelves, and wholesale warehouse aisles"
                referrerPolicy="no-referrer"
                onError={() => setBackdropFailed(true)}
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : (
              <svg
                className="pointer-events-none absolute inset-0 w-full h-full opacity-20 text-slate-500"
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

            {/* Measured Multi-Stop Scrim for >= 4.5:1 Contrast */}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/60 to-slate-950/75"
            />

            {/* Top Brand Lockup */}
            <div className="relative z-10 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-slate-950/45 backdrop-blur-sm border border-white/25 text-white flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <span className="text-base font-bold font-display tracking-wide text-white whitespace-nowrap">
                POINT OF SALE
              </span>
            </div>

            {/* Bottom Editorial Narrative & Operational Pillars */}
            <div className="relative z-10 space-y-6">
              <div className="space-y-3 max-w-lg">
                <p className="text-xs font-medium tracking-wide text-emerald-300">
                  Multi-Branch Retail Operations · Inventory &amp; Finance
                </p>
                <h2 className="text-3xl xl:text-[2.15rem] font-bold font-display leading-[1.15] tracking-tight text-white">
                  Precision retail control across every register and branch.
                </h2>
                <p className="text-sm text-slate-200/90 leading-relaxed max-w-md">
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

          {/* Right Authentication Panel */}
          <div className="lg:col-span-6 xl:col-span-5 bg-white dark:bg-[#182544] p-6 sm:p-8 lg:p-10 flex flex-col justify-center">
            {/* Compact Brand Header for Mobile / Tablet */}
            <div className="flex lg:hidden items-center gap-3 pb-5 mb-6 border-b border-[#e5e7eb] dark:border-[#304667]">
              <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#2d6cdf] to-[#5fa8ff] text-white flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </div>
              <div>
                <p className="text-sm font-bold text-[#20252c] dark:text-[#e7eaf3] font-display tracking-wide">
                  POINT OF SALE
                </p>
                <p className="text-xs text-[#717782] dark:text-[#aebbd0]">
                  Multi-Branch Retail &amp; Inventory
                </p>
              </div>
            </div>

            <div className="mb-6">
              <h1 className="text-2xl font-bold text-[#20252c] dark:text-[#e7eaf3] font-display tracking-tight">
                {panelTitle}
              </h1>
              <p className="text-xs text-[#717782] dark:text-[#aebbd0] mt-1.5 leading-relaxed">
                {panelSubtitle}
              </p>
            </div>

            {/* Verifying Email Action Code Loader */}
            {verifyingActionCode && (
              <div className="mb-4 p-4 rounded-lg bg-[#ebeefa] dark:bg-[#3454d1]/15 border border-[#c7d2fe] dark:border-[#3454d1]/40 flex items-center gap-3">
                <RefreshCw className="w-4 h-4 text-[#3454d1] dark:text-[#7f9cff] animate-spin shrink-0" />
                <p className="text-xs font-medium text-[#283c50] dark:text-[#e7eaf3]">
                  Confirming your email verification link...
                </p>
              </div>
            )}

            {/* Email Verification Required Gate (Inbuilt Firebase Email Verification) */}
            {firebaseUser && !isEmailVerified && (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-[#ebeefa]/75 dark:bg-[#3454d1]/15 border border-[#c7d2fe] dark:border-[#3454d1]/40 flex items-start gap-3">
                  <MailCheck className="w-5 h-5 text-[#3454d1] dark:text-[#7f9cff] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-[#20252c] dark:text-[#e7eaf3]">
                      {verificationDispatched
                        ? 'Check Your Email Inbox'
                        : 'Email Verification Required'}
                    </p>
                    <p className="text-xs text-[#4b5563] dark:text-[#c4d0e2] mt-1 leading-relaxed">
                      {verificationDispatched ? (
                        <>
                          A verification link was sent to{' '}
                          <strong className="font-mono text-[#20252c] dark:text-white">
                            {firebaseUser.email}
                          </strong>
                          . Open the link in that email to verify your account and confirm
                          registration.
                        </>
                      ) : (
                        <>
                          Your account (
                          <strong className="font-mono text-[#20252c] dark:text-white">
                            {firebaseUser.email}
                          </strong>
                          ) must be verified via email link before accessing your workspace or
                          registering a business. Check your inbox or send a fresh verification
                          link below.
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={checkingVerification || submitting}
                  onClick={() => void handleCheckVerificationStatus()}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-[#3454d1] hover:bg-[#2742b5] text-white text-sm font-semibold transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {checkingVerification
                      ? 'Checking Verification Status...'
                      : "I've Clicked the Link — Confirm & Continue"}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={submitting || resendCooldown > 0}
                  onClick={() => void handleResendVerificationEmail()}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-lg border border-[#dfe4ed] dark:border-[#304667] bg-white dark:bg-[#10193a] text-[#20252c] dark:text-[#e7eaf3] text-sm font-medium hover:bg-[#f8fafc] dark:hover:bg-[#202f50] transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <RefreshCw className={`w-4 h-4 ${submitting ? 'animate-spin' : ''}`} />
                  <span>
                    {resendCooldown > 0
                      ? `Resend Verification Link (${resendCooldown}s)`
                      : verificationDispatched
                        ? 'Resend Verification Link'
                        : 'Send Verification Link'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void logout()}
                  className="w-full min-h-[42px] py-2 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  Sign Out &amp; Use Another Account
                </button>
              </div>
            )}

            {/* Pending Staff Invitation Claim */}
            {firebaseUser && isEmailVerified && pendingInvitation && (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50">
                  <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                    Staff Invitation Found
                  </p>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-1 leading-relaxed">
                    You have been invited as <strong>{pendingInvitation.fullName}</strong> for{' '}
                    <span className="tabular-nums">{pendingInvitation.branchIds.length}</span>{' '}
                    branch(es). Activate your account to enter the POS workspace.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleClaimInvitation()}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {submitting ? 'Activating Account...' : 'Accept Invitation & Activate Account'}
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  Switch Account
                </button>
              </div>
            )}

            {/* Suspended Account Guard */}
            {firebaseUser && isEmailVerified && userProfile?.accountStatus === 'suspended' && (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-rose-900 dark:text-rose-200">
                      Account Suspended
                    </p>
                    <p className="text-xs text-rose-700 dark:text-rose-300 mt-1 leading-relaxed">
                      Your account ({userProfile.email}) has been suspended by an administrator.
                      Contact Head Office to restore access.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  Sign Out
                </button>
              </div>
            )}

            {/* Verified User Without Active Workspace Profile */}
            {firebaseUser &&
              isEmailVerified &&
              !pendingInvitation &&
              userProfile?.accountStatus !== 'suspended' &&
              (!userProfile || !userRole) && (
                <div className="space-y-4">
                  {authIntent === 'register' && !hasExistingRegistration ? (
                    <>
                      <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex items-start gap-3">
                        <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">
                            Account Verified
                          </p>
                          <p className="text-xs text-emerald-900 dark:text-emerald-300 mt-1 leading-relaxed">
                            <strong>{firebaseUser.email}</strong> is verified. Proceed to configure
                            your business workspace and 14-day trial.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate('/setup')}
                        className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                      >
                        <span>Continue to Business Registration</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 flex items-start gap-3">
                        <ShieldAlert className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                            {hasExistingRegistration
                              ? 'Workspace Profile Needs Sync'
                              : 'Account Not Registered Yet'}
                          </p>
                          <p className="text-xs text-amber-900 dark:text-amber-300 mt-1 leading-relaxed">
                            Signed in as <strong>{firebaseUser.email}</strong>.{' '}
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
                        className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-[#3454d1] hover:bg-[#2742b5] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                      >
                        <span>Continue to Business Registration</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    Sign Out &amp; Use Another Account
                  </button>
                </div>
              )}

            {/* Unauthenticated Sign-In / Sign-Up View */}
            {!firebaseUser && (
              <div className="space-y-4">
                {emailLinkConfirmedBanner && (
                  <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
                      Email verified successfully. Sign in below to continue to your business
                      registration or POS workspace.
                    </p>
                  </div>
                )}

                {emailLinkError && (
                  <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
                      {emailLinkError}
                    </p>
                  </div>
                )}

                {hasInviteLink && (
                  <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex items-start gap-2.5">
                    <MailCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-emerald-900 dark:text-emerald-300 leading-relaxed">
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

                <div className="grid grid-cols-2 gap-1 p-1 bg-[#f3f4f6] dark:bg-[#10193a] rounded-lg text-xs font-medium border border-[#e5e7eb] dark:border-[#263257]">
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
                        ? 'bg-white dark:bg-[#182544] text-[#20252c] dark:text-[#e7eaf3] shadow-xs font-semibold'
                        : 'text-[#717782] dark:text-[#aebbd0] hover:text-[#20252c] dark:hover:text-[#e7eaf3]'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signup');
                      setAuthIntent('register');
                      setConfirmPassword('');
                      setShowConfirmPassword(false);
                    }}
                    className={`py-2 px-3 rounded-md transition-colors whitespace-nowrap ${
                      authMode === 'signup'
                        ? 'bg-white dark:bg-[#182544] text-[#20252c] dark:text-[#e7eaf3] shadow-xs font-semibold'
                        : 'text-[#717782] dark:text-[#aebbd0] hover:text-[#20252c] dark:hover:text-[#e7eaf3]'
                    }`}
                  >
                    Register Business
                  </button>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleGoogleLogin()}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-lg border border-[#dfe4ed] dark:border-[#304667] bg-white dark:bg-[#10193a] text-[#20252c] dark:text-[#e7eaf3] text-sm font-medium hover:bg-[#f8fafc] dark:hover:bg-[#202f50] transition-colors flex items-center justify-center gap-3 disabled:opacity-50 whitespace-nowrap"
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
                  <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                  <span className="shrink mx-3 text-xs text-slate-400 dark:text-slate-500">
                    {authMode === 'signup' ? 'Or register with email' : 'Or sign in with email'}
                  </span>
                  <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                </div>

                <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-3.5">
                  {authMode === 'signup' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Owner Full Name
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          required
                          minLength={2}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Kwame Mensah"
                          className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-[#e1e4e8] dark:border-[#304667] rounded-lg bg-white dark:bg-[#10193a] text-[#283c50] dark:text-[#e7eaf3] placeholder:text-slate-400 focus:outline-none focus:border-[#3454d1]"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-[#283c50] dark:text-[#c4d0e2] mb-1">
                      Work Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@company.com"
                        className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-[#e1e4e8] dark:border-[#304667] rounded-lg bg-white dark:bg-[#10193a] text-[#283c50] dark:text-[#e7eaf3] placeholder:text-slate-400 focus:outline-none focus:border-[#3454d1]"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-medium text-[#283c50] dark:text-[#c4d0e2]">
                        {authMode === 'signup' ? (
                          <>
                            Create Password{' '}
                            <span className="font-normal text-slate-400 dark:text-slate-500">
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
                          className="text-xs font-medium text-[#3454d1] dark:text-[#7f9cff] hover:underline whitespace-nowrap"
                        >
                          Forgot password?
                        </Link>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                        minLength={authMode === 'signup' ? 8 : undefined}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full min-h-[42px] pl-9 pr-10 py-2 text-sm border border-[#e1e4e8] dark:border-[#304667] rounded-lg bg-white dark:bg-[#10193a] text-[#283c50] dark:text-[#e7eaf3] placeholder:text-slate-400 focus:outline-none focus:border-[#3454d1]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {authMode === 'signup' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Confirm Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showConfirmPassword ? 'text' : 'password'}
                          required
                          autoComplete="new-password"
                          minLength={8}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          aria-invalid={confirmPassword.length > 0 && password !== confirmPassword}
                          placeholder="Re-enter password"
                          className={`w-full min-h-[42px] pl-9 pr-10 py-2 text-sm border rounded-lg bg-white dark:bg-[#10193a] text-[#283c50] dark:text-[#e7eaf3] placeholder:text-slate-400 focus:outline-none ${
                            confirmPassword.length > 0 && password !== confirmPassword
                              ? 'border-rose-400 dark:border-rose-500 focus:border-rose-500'
                              : confirmPassword.length > 0 && password === confirmPassword
                                ? 'border-emerald-400 dark:border-emerald-500 focus:border-emerald-500'
                                : 'border-[#e1e4e8] dark:border-[#304667] focus:border-[#3454d1]'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword((prev) => !prev)}
                          aria-label={
                            showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                          }
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded"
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
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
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
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap"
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

                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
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
