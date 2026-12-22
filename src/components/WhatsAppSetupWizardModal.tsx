import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  MessageCircle,
  Phone,
  Server,
  ShieldCheck,
  X,
} from 'lucide-react';

interface WhatsAppSetupWizardModalProps {
  open: boolean;
  onClose: () => void;
  envSuffix: string;
  businessName: string;
  initialPhoneNumberId: string;
  canManage: boolean;
  onApplyPhoneNumberId: (phoneNumberId: string, switchToCloudApi: boolean) => void;
}

interface WizardStep {
  title: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const STEPS: WizardStep[] = [
  { title: 'Create a Meta Developer App', shortLabel: 'Create App', icon: MessageCircle },
  { title: 'Add WhatsApp to Your App', shortLabel: 'Add Product', icon: CheckCircle2 },
  { title: 'Copy Phone Number ID', shortLabel: 'Phone ID', icon: Phone },
  { title: 'Generate Permanent Access Token', shortLabel: 'Access Token', icon: KeyRound },
  { title: 'Add Your Live Business Number', shortLabel: 'Live Number', icon: ShieldCheck },
  { title: 'Configure Server Env & Finish', shortLabel: 'Server Env', icon: Server },
];

export function WhatsAppSetupWizardModal({
  open,
  onClose,
  envSuffix,
  businessName,
  initialPhoneNumberId,
  canManage,
  onApplyPhoneNumberId,
}: WhatsAppSetupWizardModalProps) {
  const [step, setStep] = useState(0);
  const [draftPhoneId, setDraftPhoneId] = useState(initialPhoneNumberId);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [usePerBusinessKeys, setUsePerBusinessKeys] = useState(true);

  useEffect(() => {
    if (open) {
      setStep(0);
      setDraftPhoneId(initialPhoneNumberId);
      setCopiedKey(null);
    }
  }, [open, initialPhoneNumberId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const tokenEnvName = usePerBusinessKeys
    ? `WHATSAPP_ACCESS_TOKEN_${envSuffix}`
    : 'WHATSAPP_ACCESS_TOKEN';
  const phoneIdEnvName = usePerBusinessKeys
    ? `WHATSAPP_PHONE_NUMBER_ID_${envSuffix}`
    : 'WHATSAPP_PHONE_NUMBER_ID';
  const cleanPhoneId = draftPhoneId.replace(/\D/g, '');
  const envSnippet = `${tokenEnvName}="PASTE_YOUR_META_SYSTEM_USER_TOKEN_HERE"\n${phoneIdEnvName}="${cleanPhoneId || 'PASTE_YOUR_PHONE_NUMBER_ID'}"`;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  const handleFinish = () => {
    if (canManage) {
      onApplyPhoneNumberId(cleanPhoneId, true);
    }
    onClose();
  };

  const progressPct = ((step + 1) / STEPS.length) * 100;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wa-wizard-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <MessageCircle className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h2
                id="wa-wizard-title"
                className="text-sm font-bold text-[#172033] dark:text-white truncate"
              >
                Meta WhatsApp Cloud API Setup Guide
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Step {step + 1} of {STEPS.length} · {businessName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup guide"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Progress Bar + Step Rail */}
        <div className="px-5 pt-3 pb-2 bg-[#F8FAFC] dark:bg-[#0B1320] border-b border-[#E2E8F0] dark:border-slate-800 shrink-0 space-y-2.5">
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
            {STEPS.map((s, idx) => {
              const active = idx === step;
              const done = idx < step;
              return (
                <button
                  key={s.shortLabel}
                  type="button"
                  onClick={() => setStep(idx)}
                  className={`px-2 py-1.5 rounded-lg text-[10px] font-semibold border transition-colors text-center truncate cursor-pointer ${
                    active
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : done
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                        : 'bg-white dark:bg-[#111C2E] text-slate-600 dark:text-slate-400 border-[#E2E8F0] dark:border-slate-800 hover:border-blue-400'
                  }`}
                >
                  {idx + 1}. {s.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#EFF6FF] dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-400 font-bold text-[11px]">
              {step + 1}
            </span>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              {STEPS[step].title}
            </h3>
          </div>

          {step === 0 && (
            <div className="space-y-3">
              <p>
                Open the <strong>Meta for Developers</strong> portal and sign in with the Facebook
                account linked to your business.
              </p>
              <ol className="list-decimal pl-5 space-y-1.5">
                <li>
                  Click <strong>My Apps</strong> in the top-right corner, then click{' '}
                  <strong>Create App</strong>.
                </li>
                <li>
                  Select <strong>Other → Next → Business</strong> (or choose{' '}
                  <strong>Connect with customers through WhatsApp</strong> if shown).
                </li>
                <li>
                  Enter an app name (for example, <strong>{businessName} POS Receipts</strong>),
                  confirm your contact email, and click <strong>Create app</strong>.
                </li>
              </ol>
              <a
                href="https://developers.facebook.com/apps"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Meta Developer Portal
              </a>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <p>
                Inside your new Meta app dashboard, enable the WhatsApp Cloud API product.
              </p>
              <ol className="list-decimal pl-5 space-y-1.5">
                <li>
                  Scroll to the <strong>Add products to your app</strong> section and find{' '}
                  <strong>WhatsApp</strong>.
                </li>
                <li>
                  Click <strong>Set up</strong> on the WhatsApp card.
                </li>
                <li>
                  Select your existing <strong>Meta Business Portfolio</strong> (or create a new
                  one when prompted) and click <strong>Continue</strong>.
                </li>
              </ol>
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-3 text-[11px] text-slate-600 dark:text-slate-300">
                Meta automatically provides a free <strong>Test Number</strong> so you can verify
                message delivery before switching to your real business phone number.
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <p>
                In the left sidebar of your Meta app, navigate to{' '}
                <strong>WhatsApp → API Setup</strong>.
              </p>
              <ol className="list-decimal pl-5 space-y-1.5">
                <li>
                  Under <strong>Send and receive messages</strong>, select the sender phone number.
                </li>
                <li>
                  Find the numeric <strong>Phone number ID</strong> (this is{' '}
                  <em>not</em> the phone number itself—it is usually a 15-digit ID).
                </li>
                <li>
                  Click the copy icon next to it. That value is your{' '}
                  <span className="font-mono font-semibold">WHATSAPP_PHONE_NUMBER_ID</span>.
                </li>
              </ol>

              <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/25 p-3.5 space-y-2">
                <label className="block text-[11px] font-semibold text-[#172033] dark:text-white">
                  Paste your Phone Number ID here (optional — safe, not a secret):
                </label>
                <input
                  type="text"
                  maxLength={32}
                  disabled={!canManage}
                  value={draftPhoneId}
                  onChange={(e) => setDraftPhoneId(e.target.value.replace(/\D/g, ''))}
                  placeholder="e.g. 123456789012345"
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Clicking <strong>Finish &amp; Apply</strong> on the last step will copy this ID
                  into your Settings form automatically.
                </p>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <p>
                The token on the API Setup screen is only temporary and{' '}
                <strong>expires after 24 hours</strong>. For uninterrupted live receipts, create a{' '}
                <strong>permanent System User token</strong>:
              </p>
              <ol className="list-decimal pl-5 space-y-1.5">
                <li>Open <strong>Meta Business Settings</strong> below.</li>
                <li>
                  Go to <strong>Users → System Users → Add</strong>, name it (e.g.{' '}
                  <strong>POS Messaging Bot</strong>), and choose the <strong>Admin</strong> role.
                </li>
                <li>
                  Click <strong>Assign Assets</strong> and grant full control to your{' '}
                  <strong>App</strong> and your <strong>WhatsApp Account</strong>.
                </li>
                <li>
                  Click <strong>Generate New Token</strong>, select your app, choose{' '}
                  <strong>Never</strong> (or longest available expiry), and check:
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <code className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-mono text-[11px]">
                      whatsapp_business_messaging
                    </code>
                    <code className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-mono text-[11px]">
                      whatsapp_business_management
                    </code>
                  </div>
                </li>
                <li>Copy and save the token securely—Meta will only show it once.</li>
              </ol>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href="https://business.facebook.com/settings/system-users"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Meta System Users
                </a>
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-[11px] text-amber-900 dark:text-amber-200">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Never paste <span className="font-mono font-semibold">WHATSAPP_ACCESS_TOKEN</span>{' '}
                  into browser settings, screenshots, or Git. It belongs only in your server
                  environment secrets.
                </span>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3">
              <p>
                Once testing works, connect your real business WhatsApp number so customers see
                your official brand name:
              </p>
              <ol className="list-decimal pl-5 space-y-1.5">
                <li>
                  In <strong>WhatsApp → API Setup</strong>, scroll to Step 5 and click{' '}
                  <strong>Add phone number</strong>.
                </li>
                <li>
                  Fill in your WhatsApp Business display name, category, and number, then verify it
                  with the SMS or voice code Meta sends.
                </li>
                <li>
                  Copy the new live <strong>Phone number ID</strong> and replace your test ID in
                  both Settings and your server environment.
                </li>
                <li>
                  Add a billing payment method in <strong>Meta WhatsApp Manager</strong> before
                  messaging customers outside Meta’s free tier.
                </li>
              </ol>
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-3 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                <p className="font-semibold text-[#172033] dark:text-white">
                  Important Meta messaging rule
                </p>
                <p>
                  Free-form text messages can be sent inside a 24-hour customer reply window. For
                  initiating new messages to customers who haven’t messaged you recently, Meta
                  requires pre-approved <strong>Message Templates</strong> in WhatsApp Manager.
                </p>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-3">
              <p>
                Add these two environment variables to your server/hosting secrets (e.g. Cloud Run,
                Vercel, or <span className="font-mono">.env</span>) and restart the server. If they
                are empty, the app automatically falls back to one-click{' '}
                <span className="font-mono">wa.me</span> links.
              </p>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setUsePerBusinessKeys(true)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                    usePerBusinessKeys
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[#F5F7FB] dark:bg-[#0B1320] text-slate-700 dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700'
                  }`}
                >
                  Per-Business Keys ({businessName})
                </button>
                <button
                  type="button"
                  onClick={() => setUsePerBusinessKeys(false)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                    !usePerBusinessKeys
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[#F5F7FB] dark:bg-[#0B1320] text-slate-700 dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700'
                  }`}
                >
                  Global Default Keys
                </button>
              </div>

              <div className="rounded-xl border border-slate-700 bg-[#0B1320] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Server Environment Variables
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText('snippet', envSnippet)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 cursor-pointer"
                  >
                    {copiedKey === 'snippet' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy Snippet
                      </>
                    )}
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-emerald-300 whitespace-pre-wrap break-all">
                  {envSnippet}
                </pre>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void copyText('token_name', tokenEnvName)}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] hover:border-blue-400 text-[11px] font-mono cursor-pointer"
                >
                  <span className="truncate">{tokenEnvName}</span>
                  {copiedKey === 'token_name' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void copyText('phone_name', phoneIdEnvName)}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] hover:border-blue-400 text-[11px] font-mono cursor-pointer"
                >
                  <span className="truncate">{phoneIdEnvName}</span>
                  {copiedKey === 'phone_name' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                </button>
              </div>

              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                After saving the server variables and restarting, use the{' '}
                <strong>Test this template</strong> button on the WhatsApp Settings tab to verify
                live delivery.
              </p>
            </div>
          )}
        </div>

        {/* Footer Navigation */}
        <div className="px-5 py-3.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs font-semibold text-[#172033] dark:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </button>

          {step < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              Next Step
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleFinish}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {canManage ? 'Finish & Apply to Settings' : 'Done'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
