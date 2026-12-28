import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import supermarketPosBackdrop from '../assets/images/supermarket_pos_warehouse_1796215878412.jpg';
import { OtpCodeInput } from '../components/OtpCodeInput';
import { SkymaxLogo } from '../components/SkymaxLogo';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { formatAuthErrorMessage } from '../lib/authErrors';
import {
  confirmPasswordResetOtp,
  OtpApiError,
  sendPasswordResetOtp,
} from '../lib/otpAuthClient';

export function ForgotPasswordPage() {
  const { firebaseUser, googleOtpRequired, userProfile, requestPasswordReset } = useAuth();
  const { notify } = useToast();

  const isSignedInWorkspace = Boolean(
    firebaseUser && !googleOtpRequired && userProfile?.accountStatus === 'active'
  );

  const [step, setStep] = useState<'request' | 'verify' | 'done' | 'fallback_link'>('request');
  const [email, setEmail] = useState(() => firebaseUser?.email || '');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [challengeToken, setChallengeToken] = useState<string | undefined>(undefined);
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [fallbackAvailable, setFallbackAvailable] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [backdropFailed, setBackdropFailed] = useState(false);

  useEffect(() => {
    if (!email && firebaseUser?.email) {
      setEmail(firebaseUser.email);
    }
  }, [email, firebaseUser?.email]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleRequestOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSubmitting(true);
    setErrorMessage('');
    try {
      const res = await sendPasswordResetOtp(email);
      setChallengeToken(res.challengeToken);
      setMaskedEmail(res.maskedEmail || email.trim());
      setCooldown(res.cooldownSeconds || 60);
      setStep('verify');
      notify(
        'success',
        'Reset Code Sent',
        `Check ${res.maskedEmail || email.trim()} for your 6-digit reset code.`
      );
    } catch (err) {
      if (err instanceof OtpApiError) {
        if (err.code === 'otp_cooldown') {
          setCooldown(err.retryAfterSeconds || 60);
          setStep('verify');
          return;
        }
        if (
          err.code === 'email_provider_not_configured' ||
          err.code === 'password_reset_admin_unavailable'
        ) {
          setFallbackAvailable(true);
        }
      }
      const message = formatAuthErrorMessage(
        err,
        'Could not send verification code.'
      );
      setErrorMessage(message);
      notify('error', 'Reset Request Failed', message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    if (code.trim().length !== 6) {
      setErrorMessage('Enter the 6-digit verification code sent to your email.');
      return;
    }
    if (newPassword.length < 8) {
      setErrorMessage('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await confirmPasswordResetOtp({
        email,
        code: code.trim(),
        newPassword,
        challengeToken,
      });
      setStep('done');
      notify(
        'success',
        'Password Reset Complete',
        'You can now sign in with your new password.'
      );
    } catch (err) {
      if (err instanceof OtpApiError && err.code === 'password_reset_admin_unavailable') {
        setFallbackAvailable(true);
      }
      const message = formatAuthErrorMessage(err, 'Could not reset password.');
      setErrorMessage(message);
      notify('error', 'Password Reset Failed', message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetLinkFallback = async () => {
    if (!email.trim()) {
      setErrorMessage('Enter your email address first.');
      return;
    }
    setSubmitting(true);
    setErrorMessage('');
    try {
      await requestPasswordReset(email);
      setStep('fallback_link');
      notify('success', 'Reset Link Sent', 'Check your inbox for password reset instructions.');
    } catch (err) {
      const message = formatAuthErrorMessage(err, 'Could not send password reset link.');
      setErrorMessage(message);
      notify('error', 'Reset Failed', message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#F8FAFC] dark:bg-[#0B1320] flex items-center justify-center p-4 sm:p-6 overflow-hidden">
      {!backdropFailed && (
        <img
          src={supermarketPosBackdrop}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          onError={() => setBackdropFailed(true)}
          className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-[0.04] dark:opacity-10"
        />
      )}

      <div className="relative z-10 max-w-md w-full bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 enterprise-modal-in rounded-xl p-6 sm:p-8 shadow-lg">
        <div className="flex items-center justify-between mb-6 pb-4 border-b border-[#E2E8F0] dark:border-slate-800">
          <Link
            to={isSignedInWorkspace ? '/dashboard' : '/login'}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            {isSignedInWorkspace ? 'Back to Workspace' : 'Back to Sign In'}
          </Link>
          <div className="group inline-flex items-center gap-2.5 text-sm font-bold text-[#14243A] dark:text-white tracking-wide">
            <SkymaxLogo className="h-9 w-auto max-w-[96px]" roundedClassName="rounded-lg" />
            <span>SkymaxPOS</span>
          </div>
        </div>

        <h1 className="text-xl font-bold text-[#0F172A] dark:text-white tracking-tight">
          {step === 'done' ? 'Password Updated' : 'Reset Account Password'}
        </h1>
        <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1.5 mb-5 leading-relaxed">
          {step === 'request'
            ? 'Enter your registered email address to receive a 6-digit OTP verification code.'
            : step === 'verify'
              ? `Enter the 6-digit code sent to ${maskedEmail || email} and choose a new password.`
              : step === 'done'
                ? 'Your account password has been updated securely.'
                : 'A standard password reset link has been emailed to your inbox.'}
        </p>

        {errorMessage && (
          <div className="mb-4 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-[#DC2626] dark:text-red-400 shrink-0 mt-0.5" />
            <div className="text-xs text-red-800 dark:text-red-200 leading-relaxed space-y-2">
              <p>{errorMessage}</p>
              {fallbackAvailable && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleResetLinkFallback()}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#2563EB] dark:text-blue-300 hover:underline"
                >
                  <span>Send password reset link instead</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {step === 'request' && (
          <form onSubmit={(e) => void handleRequestOtp(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-blue-600 dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@company.com"
                  className="w-full min-h-[42px] pl-10 pr-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <span>{submitting ? 'Sending Reset Code...' : 'Send 6-Digit Reset Code'}</span>
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>
        )}

        {step === 'verify' && (
          <form onSubmit={(e) => void handleConfirmReset(e)} className="space-y-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="reset-otp-0"
                  className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                >
                  6-Digit Verification Code
                </label>
                <span className="text-[11px] font-mono text-[#64748B] dark:text-slate-400">
                  {code.length}/6 digits
                </span>
              </div>
              <OtpCodeInput
                value={code}
                onChange={(val) => {
                  setCode(val);
                  if (errorMessage) setErrorMessage('');
                }}
                autoFocus
                disabled={submitting}
                hasError={Boolean(errorMessage)}
                idPrefix="reset-otp"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                New Password{' '}
                <span className="font-normal text-[#64748B] dark:text-slate-400">
                  (min. 8 characters)
                </span>
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full min-h-[42px] pl-10 pr-10 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((p) => !p)}
                  aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] dark:text-slate-400"
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                Confirm New Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className={`w-full min-h-[42px] pl-10 pr-10 py-2 text-sm border rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none ${
 confirmPassword.length > 0 && newPassword !== confirmPassword
 ? 'border-[#DC2626] dark:border-red-500'
 : confirmPassword.length > 0 && newPassword === confirmPassword
 ? 'border-[#16A34A] dark:border-emerald-400'
 : 'border-[#E2E8F0] dark:border-slate-700 focus:border-[#2563EB]'
 }`}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((p) => !p)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] dark:text-slate-400"
                >
                  {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || code.length !== 6}
              className="inline-flex items-center justify-center gap-2 w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <span>{submitting ? 'Updating Password...' : 'Verify Code & Reset Password'}</span>
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={submitting || cooldown > 0}
                onClick={() => void handleRequestOtp()}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Code'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep('request');
                  setCode('');
                  setErrorMessage('');
                }}
                className="text-xs font-medium text-[#64748B] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white"
              >
                Change Email
              </button>
            </div>
          </form>
        )}

        {step === 'done' && (
          <div className="space-y-4">
            <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-[#16A34A] dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-xs text-[#0F172A] dark:text-slate-200 leading-relaxed">
                Password updated for <strong>{email}</strong>.{' '}
                {isSignedInWorkspace
                  ? 'You can continue in your workspace or sign in again with your new password.'
                  : 'Sign in using your new password.'}
              </div>
            </div>
            <Link
              to={isSignedInWorkspace ? '/dashboard' : '/login'}
              className="inline-flex items-center justify-center gap-2 w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <span>{isSignedInWorkspace ? 'Return to Workspace' : 'Continue to Sign In'}</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        )}

        {step === 'fallback_link' && (
          <div className="space-y-4">
            <div className="p-4 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/60 flex items-start gap-3">
              <MailCheck className="w-5 h-5 text-[#0D9488] dark:text-teal-400 shrink-0 mt-0.5" />
              <div className="text-xs text-[#0F172A] dark:text-slate-200 leading-relaxed">
                Password reset instructions have been dispatched to <strong>{email}</strong>.
              </div>
            </div>
            <Link
              to={isSignedInWorkspace ? '/dashboard' : '/login'}
              className="inline-flex items-center justify-center gap-2 w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <span>{isSignedInWorkspace ? 'Return to Workspace' : 'Back to Sign In'}</span>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
