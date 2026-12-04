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
    <div className="relative min-h-screen bg-[#E6EDF8] dark:bg-[#060C1A] flex items-center justify-center p-4 sm:p-6 overflow-hidden">
      {!backdropFailed && (
        <img
          src={supermarketPosBackdrop}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          onError={() => setBackdropFailed(true)}
          className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-105 blur-[3px] opacity-[0.09] dark:opacity-18"
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(37,70,208,0.14),transparent_52%),radial-gradient(ellipse_at_bottom_right,rgba(14,134,146,0.12),transparent_54%)]"
      />

      <div className="relative z-10 max-w-md w-full api-glass-card rounded-2xl p-6 sm:p-7 shadow-[0_24px_60px_rgba(15,23,42,0.14)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.60)]">
        <div className="flex items-center justify-between mb-5 pb-4 border-b border-[#CBD8EA] dark:border-slate-800">
          <Link
            to="/login"
            className="api-pill-btn group px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5 hubnet-icon-swing" />
            Back to Sign In
          </Link>
          <div className="inline-flex items-center gap-2 text-xs font-bold text-[#0F172A] dark:text-white font-display tracking-wide">
            <span className="api-medallion w-7 h-7 text-[#2546D0] dark:text-blue-400">
              <Building2 className="w-3.5 h-3.5 hubnet-icon-swing" />
            </span>
            <span>POINT OF SALE</span>
          </div>
        </div>

        <h1 className="text-xl font-extrabold text-[#0F172A] dark:text-white font-display tracking-tight">
          Reset Account Password
        </h1>
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 mb-5 leading-relaxed">
          Enter your registered staff email address to receive a Firebase password reset link.
        </p>

        {sent ? (
          <div className="p-4 rounded-xl bg-[#DCE6FF] dark:bg-blue-950/50 border border-[#B4C6F7] dark:border-blue-800/60 flex items-start gap-3">
            <MailCheck className="w-5 h-5 text-[#2546D0] dark:text-blue-400 shrink-0 mt-0.5 hubnet-icon-swing-idle" />
            <div className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
              Password reset instructions have been dispatched to <strong>{email}</strong>.
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#2546D0] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@company.com"
                  className="w-full min-h-[40px] pl-10 pr-3.5 py-2 text-sm border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#2546D0]"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[42px] py-2.5 px-4 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shadow-[0_10px_22px_rgba(37,70,208,0.28)]"
            >
              {submitting ? 'Sending Reset Link...' : 'Send Password Reset Email'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
