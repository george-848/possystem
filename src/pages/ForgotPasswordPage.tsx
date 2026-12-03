import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Building2, Mail, MailCheck } from 'lucide-react';
import supermarketPosBackdrop from '../assets/images/supermarket_pos_warehouse_1796215878412.jpg';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';

export function ForgotPasswordPage() {
  const { requestPasswordReset } = useAuth();
  const { notify } = useToast();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await requestPasswordReset(email);
      setSent(true);
      notify('success', 'Reset Link Sent', 'Check your inbox for password reset instructions.');
    } catch (err) {
      notify(
        'error',
        'Reset Request Failed',
        err instanceof Error ? err.message : 'Could not send password reset email.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#121a2d] flex items-center justify-center p-4 sm:p-6 overflow-hidden">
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

      <div className="relative z-10 max-w-md w-full bg-white dark:bg-[#182544] border border-white/12 dark:border-[#304667] rounded-2xl p-6 sm:p-8 shadow-[0_24px_64px_rgba(2,6,23,0.55)]">
        <div className="flex items-center justify-between mb-6 pb-4 border-b border-[#e5e7eb] dark:border-[#304667]">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#717782] dark:text-[#aebbd0] hover:text-[#20252c] dark:hover:text-[#e7eaf3] whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Sign In
          </Link>
          <div className="inline-flex items-center gap-2 text-xs font-bold text-[#20252c] dark:text-[#e7eaf3] font-display tracking-wide">
            <Building2 className="w-4 h-4 text-[#3454d1] dark:text-[#7f9cff]" />
            <span>POINT OF SALE</span>
          </div>
        </div>

        <h1 className="text-xl font-bold text-[#20252c] dark:text-[#e7eaf3] font-display tracking-tight">
          Reset Account Password
        </h1>
        <p className="text-xs text-[#717782] dark:text-[#aebbd0] mt-1.5 mb-6 leading-relaxed">
          Enter your registered staff email address to receive a Firebase password reset link.
        </p>

        {sent ? (
          <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex items-start gap-3">
            <MailCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
              Password reset instructions have been dispatched to <strong>{email}</strong>.
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#283c50] dark:text-[#c4d0e2] mb-1">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@company.com"
                  className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-[#e1e4e8] dark:border-[#304667] rounded-lg bg-white dark:bg-[#10193a] text-[#283c50] dark:text-[#e7eaf3] placeholder:text-slate-400 focus:outline-none focus:border-[#3454d1]"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-[#3454d1] hover:bg-[#2742b5] text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Sending Reset Link...' : 'Send Password Reset Email'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
