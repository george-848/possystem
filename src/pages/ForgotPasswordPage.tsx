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
    <div className="relative min-h-screen bg-[#F5F7FB] dark:bg-[#0B1320] flex items-center justify-center p-4 sm:p-6 overflow-hidden">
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

      <div className="relative z-10 max-w-md w-full api-glass-card enterprise-modal-in rounded-xl p-6 sm:p-8 shadow-lg">
        <div className="flex items-center justify-between mb-6 pb-4 border-b border-[#E2E8F0] dark:border-slate-800">
          <Link
            to="/login"
            className="api-pill-btn px-3 py-1.5 text-xs font-semibold text-[#172033] dark:text-slate-200 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 enterprise-swing" />
            Back to Sign In
          </Link>
          <div className="group inline-flex items-center gap-2 text-xs font-bold text-[#14243A] dark:text-white tracking-wide">
            <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm shadow-blue-600/25 flex items-center justify-center">
              <Building2 className="w-3.5 h-3.5 enterprise-swing" />
            </span>
            <span>POINT OF SALE</span>
          </div>
        </div>

        <h1 className="text-xl font-bold text-[#172033] dark:text-white tracking-tight">
          Reset Account Password
        </h1>
        <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1.5 mb-5 leading-relaxed">
          Enter your registered staff email address to receive a Firebase password reset link.
        </p>

        {sent ? (
          <div className="p-4 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/60 flex items-start gap-3">
            <MailCheck className="w-5 h-5 text-[#0D9488] dark:text-teal-400 shrink-0 mt-0.5 enterprise-swing" />
            <div className="text-xs text-[#172033] dark:text-slate-200 leading-relaxed">
              Password reset instructions have been dispatched to <strong>{email}</strong>.
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1.5">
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
                  className="w-full min-h-[40px] pl-10 pr-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Sending Reset Link...' : 'Send Password Reset Email'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
