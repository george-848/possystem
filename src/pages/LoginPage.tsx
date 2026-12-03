import React, { useEffect, useState } from 'react';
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
  ShieldAlert,
  ShieldCheck,
  User,
  UserCheck,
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
    googleRegistrationVerified,
    acceptPendingInvitation,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    verifyOwnerAccountForSetup,
    reverifyWithGooglePopup,
    sendVerificationEmailForCurrentUser,
    logout,
  } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const invitedEmailParam = (searchParams.get('email') || '').trim();
  const hasInviteLink = Boolean(searchParams.get('invite') || invitedEmailParam);

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authIntent, setAuthIntent] = useState<'signin' | 'register'>(readAuthIntent);
  const [showVerifyGate, setShowVerifyGate] = useState(false);
  const [confirmVerifyEmail, setConfirmVerifyEmail] = useState('');
  const [ownerAttested, setOwnerAttested] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(invitedEmailParam);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const isUnregisteredSignedIn = Boolean(
    firebaseUser &&
      !loadingProfile &&
      !pendingInvitation &&
      userProfile?.accountStatus !== 'suspended' &&
      (!userProfile || !userRole)
  );

  // Determine whether user needs to see the "Not Registered" notice or the "Verify Google Account" step
  useEffect(() => {
    if (!firebaseUser) {
      setShowVerifyGate(false);
      setConfirmVerifyEmail('');
      setOwnerAttested(false);
      return;
    }
    if (loadingProfile) return;

    if (authIntent === 'register' && isUnregisteredSignedIn) {
      setShowVerifyGate(true);
    }
  }, [firebaseUser, loadingProfile, authIntent, isUnregisteredSignedIn]);

  // If user is already verified for setup and clicked verify, allow direct entry
  const handleGoogleLogin = async () => {
    const intent = authMode === 'signup' ? 'register' : 'signin';
    setAuthIntent(intent);
    writeAuthIntent(intent);
    setShowVerifyGate(intent === 'register');
    setConfirmVerifyEmail('');
    setOwnerAttested(false);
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
    setShowVerifyGate(intent === 'register');
    setConfirmVerifyEmail('');
    setOwnerAttested(false);
    setSubmitting(true);
    try {
      if (intent === 'register') {
        await signUpWithEmail(email, password, fullName);
        await sendVerificationEmailForCurrentUser().catch(() => {});
        notify(
          'success',
          'Account Created — Verification Required',
          'Verify your email address before proceeding to business registration.'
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

  const handleVerifyAndProceed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerAttested) {
      notify(
        'error',
        'Confirmation Required',
        'Confirm that you are registering this business workspace as the Account Owner.'
      );
      return;
    }
    setSubmitting(true);
    try {
      await verifyOwnerAccountForSetup(confirmVerifyEmail);
      notify(
        'success',
        'Account Verified',
        'Your Google/owner identity is verified. Complete your business workspace details.'
      );
      navigate('/setup', { replace: true });
    } catch (err) {
      notify(
        'error',
        'Verification Incomplete',
        err instanceof Error ? err.message : 'Unable to verify your account.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGooglePopupReverify = async () => {
    setSubmitting(true);
    try {
      await reverifyWithGooglePopup();
      notify(
        'success',
        'Google Account Verified',
        'Ownership confirmed via Google. Proceeding to business registration.'
      );
      navigate('/setup', { replace: true });
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      notify(
        'error',
        'Google Verification Failed',
        err instanceof Error ? err.message : 'Unable to re-verify your Google account.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerificationEmail = async () => {
    setSubmitting(true);
    try {
      await sendVerificationEmailForCurrentUser();
      notify(
        'success',
        'Verification Email Sent',
        `Check ${firebaseUser?.email || 'your inbox'} for the verification link, then return here.`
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
    ? pendingInvitation
      ? 'Activate Staff Workspace'
      : userProfile?.accountStatus === 'suspended'
        ? 'Account Access Restricted'
        : showVerifyGate || googleRegistrationVerified
          ? 'Verify Account Before Setup'
          : hasExistingRegistration
            ? 'Workspace Registration Check'
            : 'No Registered Business Found'
    : authMode === 'signup'
      ? 'Create Owner Account'
      : 'Welcome back';

  const panelSubtitle = firebaseUser
    ? pendingInvitation
      ? 'Verify your branch invitation below to enter the POS console.'
      : userProfile?.accountStatus === 'suspended'
        ? 'Your organization administrator has paused access for this profile.'
        : showVerifyGate || googleRegistrationVerified
          ? 'Verify your Google account ownership before entering the business registration page.'
          : 'We checked our registry for this Google account and found no active store profile.'
    : authMode === 'signup'
      ? 'Register with Google or email, verify your account, then configure your retail branches.'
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

            {/* Pending Staff Invitation Claim */}
            {firebaseUser && pendingInvitation && (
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
            {firebaseUser && userProfile?.accountStatus === 'suspended' && (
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

            {/* Authenticated User Without Active Workspace Role */}
            {firebaseUser &&
              !pendingInvitation &&
              userProfile?.accountStatus !== 'suspended' &&
              (!userProfile || !userRole) && (
                <div className="space-y-4">
                  {/* Step 1: When trying to Sign In with an unregistered Google account */}
                  {!showVerifyGate && !googleRegistrationVerified ? (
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
                              ? 'An organization record exists for this Google account, but your active branch user profile could not be loaded. Try signing out and back in or verifying ownership to configure a workspace.'
                              : 'No business owner or invited staff account is registered with this Google account yet. If you are a new owner, verify your Google account first to register your business.'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAuthIntent('register');
                          writeAuthIntent('register');
                          setShowVerifyGate(true);
                        }}
                        className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                      >
                        <UserCheck className="w-4 h-4" />
                        <span>Verify Google Account to Register Business</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void logout()}
                        className="w-full min-h-[44px] py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        Sign Out &amp; Use Registered Google Account
                      </button>
                    </>
                  ) : googleRegistrationVerified ? (
                    /* Step 2B: Verified & ready for /setup */
                    <>
                      <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex items-start gap-3">
                        <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">
                            Account Verified
                          </p>
                          <p className="text-xs text-emerald-900 dark:text-emerald-300 mt-1 leading-relaxed">
                            <strong>{firebaseUser.email}</strong> is verified for owner registration.
                            Proceed to configure your business workspace and 14-day trial.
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
                      <button
                        type="button"
                        onClick={() => void logout()}
                        className="w-full min-h-[44px] py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        Sign Out &amp; Switch Account
                      </button>
                    </>
                  ) : (
                    /* Step 2A: Verify Google / Owner Account Gate prior to /setup */
                    <form onSubmit={(e) => void handleVerifyAndProceed(e)} className="space-y-4">
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          1. Account Linked
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-indigo-700 dark:text-indigo-400 font-semibold">
                          2. Verify Ownership
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>3. Business Setup</span>
                      </div>

                      <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 flex items-center gap-3">
                        {firebaseUser.photoURL ? (
                          <img
                            src={firebaseUser.photoURL}
                            alt={firebaseUser.displayName || firebaseUser.email || 'Google account'}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-indigo-600 text-white flex items-center justify-center text-sm font-bold shrink-0">
                            {(firebaseUser.displayName || firebaseUser.email || 'O')[0].toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {firebaseUser.displayName || 'Account Owner'}
                          </p>
                          <p className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
                            {firebaseUser.email}
                          </p>
                          <p
                            className={`text-[11px] font-medium mt-0.5 inline-flex items-center gap-1 ${
                              firebaseUser.emailVerified
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {firebaseUser.emailVerified
                                ? 'Google email verified · Registry check passed (new owner)'
                                : 'Email verification required before business setup'}
                            </span>
                          </p>
                        </div>
                      </div>

                      {firebaseUser.emailVerified ? (
                        <>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Confirm Your Google Email to Verify Ownership
                            </label>
                            <div className="relative">
                              <Mail className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="email"
                                required
                                value={confirmVerifyEmail}
                                onChange={(e) => setConfirmVerifyEmail(e.target.value)}
                                placeholder={firebaseUser.email || 'Confirm your Google email'}
                                className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-600"
                              />
                            </div>
                          </div>

                          <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer leading-relaxed">
                            <input
                              type="checkbox"
                              checked={ownerAttested}
                              onChange={(e) => setOwnerAttested(e.target.checked)}
                              className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-indigo-600 accent-indigo-600"
                            />
                            <span>
                              I verify that <strong>{firebaseUser.email}</strong> belongs to the
                              Account Owner and should administer the new retail workspace.
                            </span>
                          </label>

                          <button
                            type="submit"
                            disabled={submitting}
                            className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap"
                          >
                            <ShieldCheck className="w-4 h-4" />
                            <span>
                              {submitting
                                ? 'Verifying Account...'
                                : 'Verify Account & Continue to Setup'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleGooglePopupReverify()}
                            className="w-full min-h-[42px] py-2 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            Or Re-authenticate via Google Popup
                          </button>
                        </>
                      ) : (
                        <>
                          <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                            A verification link has been sent to <strong>{firebaseUser.email}</strong>.
                            Open the link in your inbox, then click confirm below to unlock business
                            registration.
                          </div>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              setConfirmVerifyEmail(firebaseUser.email || '');
                              setSubmitting(true);
                              void verifyOwnerAccountForSetup(firebaseUser.email || '')
                                .then(() => {
                                  notify(
                                    'success',
                                    'Email Verified',
                                    'Proceeding to business workspace registration.'
                                  );
                                  navigate('/setup', { replace: true });
                                })
                                .catch((err) =>
                                  notify(
                                    'error',
                                    'Not Verified Yet',
                                    err instanceof Error
                                      ? err.message
                                      : 'Verify your email inbox link first.'
                                  )
                                )
                                .finally(() => setSubmitting(false));
                            }}
                            className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
                          >
                            I&apos;ve Verified My Email — Continue
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleResendVerificationEmail()}
                            className="w-full min-h-[42px] py-2 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            Resend Verification Email
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => void logout()}
                        className="w-full min-h-[42px] py-2 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        Sign Out &amp; Use Another Account
                      </button>
                    </form>
                  )}
                </div>
              )}

            {/* Unauthenticated Sign-In / Sign-Up View */}
            {!firebaseUser && (
              <div className="space-y-4">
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
                      setShowVerifyGate(false);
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
