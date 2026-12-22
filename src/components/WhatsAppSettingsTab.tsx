import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  HelpCircle,
  MessageCircle,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { WhatsAppSetupWizardModal } from './WhatsAppSetupWizardModal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { formatMoney } from '../lib/money';
import {
  buildWhatsAppUrl,
  DEFAULT_WHATSAPP_TEMPLATES,
  renderWhatsAppTemplate,
  sanitizeWhatsAppPhone,
  WHATSAPP_TEMPLATE_VARIABLES,
} from '../lib/whatsapp';
import { apiRequest } from '../services/auditService';
import { updateSystemSettings } from '../services/orgService';

type TemplateKey = 'receipt' | 'quote' | 'order' | 'debtReminder';

const TEMPLATE_META: Array<{ key: TemplateKey; label: string; description: string }> = [
  {
    key: 'receipt',
    label: 'Digital Receipt',
    description: 'Sent from the POS receipt modal after checkout.',
  },
  {
    key: 'quote',
    label: 'Quotation / Proforma',
    description: 'Used when sharing CRM quotes and proforma invoices.',
  },
  {
    key: 'order',
    label: 'Storefront Order',
    description: 'Used for online storefront order confirmations.',
  },
  {
    key: 'debtReminder',
    label: 'Debt Reminder',
    description: 'Sent to customers with open credit balances from Alerts & Digests.',
  },
];

export function WhatsAppSettingsTab({ canManage }: { canManage: boolean }) {
  const { organization, systemSettings, activeBranch } = useAuth();
  const { notify } = useToast();

  const [countryCode, setCountryCode] = useState('233');
  const [businessPhone, setBusinessPhone] = useState('');
  const [sendMode, setSendMode] = useState<'wa_me' | 'cloud_api'>('wa_me');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');

  const [receiptTemplate, setReceiptTemplate] = useState<string>(DEFAULT_WHATSAPP_TEMPLATES.receipt);
  const [quoteTemplate, setQuoteTemplate] = useState<string>(DEFAULT_WHATSAPP_TEMPLATES.quote);
  const [orderTemplate, setOrderTemplate] = useState<string>(DEFAULT_WHATSAPP_TEMPLATES.order);
  const [debtReminderTemplate, setDebtReminderTemplate] = useState<string>(
    DEFAULT_WHATSAPP_TEMPLATES.debtReminder
  );

  const [activeTemplateKey, setActiveTemplateKey] = useState<TemplateKey>('receipt');
  const [saving, setSaving] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  const [testPhone, setTestPhone] = useState('');
  const [testing, setTesting] = useState(false);
  const [testWaUrl, setTestWaUrl] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!systemSettings) return;
    setCountryCode(systemSettings.whatsappDefaultCountryCode || '233');
    setBusinessPhone(systemSettings.whatsappBusinessPhone || organization?.phone || '');
    setSendMode(systemSettings.whatsappSendMode === 'cloud_api' ? 'cloud_api' : 'wa_me');
    setPhoneNumberId(systemSettings.whatsappPhoneNumberId || '');
    setReceiptFooter(systemSettings.whatsappReceiptFooter || '');
    setReceiptTemplate(
      systemSettings.whatsappReceiptTemplate?.trim() || DEFAULT_WHATSAPP_TEMPLATES.receipt
    );
    setQuoteTemplate(
      systemSettings.whatsappQuoteTemplate?.trim() || DEFAULT_WHATSAPP_TEMPLATES.quote
    );
    setOrderTemplate(
      systemSettings.whatsappOrderTemplate?.trim() || DEFAULT_WHATSAPP_TEMPLATES.order
    );
    setDebtReminderTemplate(
      systemSettings.whatsappDebtReminderTemplate?.trim() ||
        DEFAULT_WHATSAPP_TEMPLATES.debtReminder
    );
  }, [systemSettings, organization?.phone]);

  const currentTemplateValue =
    activeTemplateKey === 'receipt'
      ? receiptTemplate
      : activeTemplateKey === 'quote'
        ? quoteTemplate
        : activeTemplateKey === 'order'
          ? orderTemplate
          : debtReminderTemplate;

  const setCurrentTemplateValue = (next: string) => {
    if (activeTemplateKey === 'receipt') setReceiptTemplate(next);
    else if (activeTemplateKey === 'quote') setQuoteTemplate(next);
    else if (activeTemplateKey === 'order') setOrderTemplate(next);
    else setDebtReminderTemplate(next);
  };

  const handleInsertVariable = (variableName: string) => {
    if (!canManage) return;
    const token = `{{${variableName}}}`;
    const el = textareaRef.current;
    if (!el) {
      setCurrentTemplateValue(`${currentTemplateValue}${token}`);
      return;
    }
    const start = el.selectionStart ?? currentTemplateValue.length;
    const end = el.selectionEnd ?? currentTemplateValue.length;
    const updated =
      currentTemplateValue.slice(0, start) + token + currentTemplateValue.slice(end);
    setCurrentTemplateValue(updated);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleResetActiveTemplate = () => {
    if (!canManage) return;
    setCurrentTemplateValue(DEFAULT_WHATSAPP_TEMPLATES[activeTemplateKey]);
  };

  const samplePreview = useMemo(() => {
    const sym = organization?.currencySymbol || 'GH₵';
    const bName = organization?.businessName || 'Your Business';
    const branchLabel = activeBranch
      ? `${activeBranch.branchName} (${activeBranch.branchCode})`
      : 'Main Branch';
    const bPhoneLine = businessPhone.trim() ? `WhatsApp: ${businessPhone.trim()}` : '';
    const footerText =
      receiptFooter.trim() || systemSettings?.receiptFooter || 'Thank you for shopping with us!';

    if (activeTemplateKey === 'receipt') {
      return renderWhatsAppTemplate(receiptTemplate, {
        businessName: bName,
        branchLine: `Branch: ${branchLabel}`,
        receiptNumber: 'RCP-2026-0042',
        customerName: 'Ama Mensah',
        items: [
          `• Bottled Water 1.5L x2 — ${formatMoney(1400, sym)}`,
          `• Roasted Cashews x1 — ${formatMoney(3500, sym)}`,
        ].join('\n'),
        subtotal: formatMoney(4900, sym),
        discountLine: `Discount: -${formatMoney(200, sym)}`,
        loyaltyLine: '',
        taxLine: `Tax: ${formatMoney(705, sym)}`,
        total: formatMoney(5405, sym),
        storeCreditLine: '',
        creditBalanceLine: '',
        paymentMethod: 'MOBILE MONEY',
        footer: footerText,
        businessPhoneLine: bPhoneLine,
      });
    }
    if (activeTemplateKey === 'quote') {
      return renderWhatsAppTemplate(quoteTemplate, {
        businessName: bName,
        quoteNumber: 'QT-2026-0018',
        customerName: 'Kwame Boateng',
        validUntil: '2026-12-31',
        items: [
          `• Office Paper Box x5 @ ${formatMoney(12000, sym)} = ${formatMoney(60000, sym)}`,
          `• Ink Cartridge Set x2 @ ${formatMoney(8500, sym)} = ${formatMoney(17000, sym)}`,
        ].join('\n'),
        total: formatMoney(77000, sym),
        notesLine: 'Notes: Free delivery within town.',
        businessPhoneLine: bPhoneLine,
      });
    }
    if (activeTemplateKey === 'order') {
      return renderWhatsAppTemplate(orderTemplate, {
        businessName: bName,
        orderNumber: 'ORD-2026-0105',
        customerName: 'Efua Osei',
        customerPhone: '+233244000111',
        fulfillmentType: 'DELIVERY',
        addressLine: 'Address: 14 Independence Ave, Accra',
        items: `• Gift Hamper Deluxe x1 — ${formatMoney(25000, sym)}`,
        total: formatMoney(25000, sym),
        businessPhoneLine: bPhoneLine,
      });
    }
    return renderWhatsAppTemplate(debtReminderTemplate, {
      businessName: bName,
      customerName: 'Kofi Asante',
      balance: formatMoney(45000, sym),
      businessPhoneLine: businessPhone.trim()
        ? `Questions? WhatsApp: ${businessPhone.trim()}`
        : '',
    });
  }, [
    activeTemplateKey,
    organization?.businessName,
    organization?.currencySymbol,
    activeBranch,
    businessPhone,
    receiptFooter,
    systemSettings?.receiptFooter,
    receiptTemplate,
    quoteTemplate,
    orderTemplate,
    debtReminderTemplate,
  ]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !systemSettings || !canManage) return;
    setSaving(true);
    try {
      const cleanCc = countryCode.replace(/\D/g, '') || '233';
      const cleanPhoneId = phoneNumberId.replace(/\D/g, '');
      await updateSystemSettings(systemSettings.settingId, organization.organizationId, {
        whatsappDefaultCountryCode: cleanCc,
        whatsappBusinessPhone: businessPhone.trim(),
        whatsappSendMode: sendMode,
        whatsappPhoneNumberId: cleanPhoneId,
        whatsappReceiptFooter: receiptFooter.trim(),
        whatsappReceiptTemplate:
          receiptTemplate.trim() === DEFAULT_WHATSAPP_TEMPLATES.receipt.trim()
            ? ''
            : receiptTemplate.trim(),
        whatsappQuoteTemplate:
          quoteTemplate.trim() === DEFAULT_WHATSAPP_TEMPLATES.quote.trim()
            ? ''
            : quoteTemplate.trim(),
        whatsappOrderTemplate:
          orderTemplate.trim() === DEFAULT_WHATSAPP_TEMPLATES.order.trim()
            ? ''
            : orderTemplate.trim(),
        whatsappDebtReminderTemplate:
          debtReminderTemplate.trim() === DEFAULT_WHATSAPP_TEMPLATES.debtReminder.trim()
            ? ''
            : debtReminderTemplate.trim(),
      });
      notify(
        'success',
        'WhatsApp Settings Saved',
        'Business delivery mode and message templates updated.'
      );
    } catch (err) {
      notify(
        'error',
        'Save Failed',
        err instanceof Error ? err.message : 'Unable to save WhatsApp settings.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestSend = async () => {
    if (!organization) return;
    const digits = sanitizeWhatsAppPhone(testPhone || businessPhone, countryCode || '233');
    if (!digits) {
      notify(
        'error',
        'Valid Phone Required',
        `Enter a phone number (e.g. 0244123456 or +${countryCode || '233'}244123456).`
      );
      return;
    }

    const fallbackUrl = buildWhatsAppUrl(digits, samplePreview);
    setTesting(true);
    setTestWaUrl(null);
    try {
      const res = await apiRequest<{
        dispatched: boolean;
        mode: string;
        waUrl?: string;
        providerError?: string;
      }>('/api/integrations/whatsapp-notify', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: organization.organizationId,
          recipientPhone: digits,
          message: samplePreview,
          sendMode,
          ...(phoneNumberId.replace(/\D/g, '').length >= 6
            ? { phoneNumberId: phoneNumberId.replace(/\D/g, '') }
            : {}),
        }),
      });
      if (res.dispatched) {
        notify('success', 'Test Sent via Cloud API', `Delivered test message to +${digits}.`);
      } else {
        setTestWaUrl(res.waUrl || fallbackUrl);
        notify(
          'info',
          'WhatsApp Link Ready',
          res.providerError
            ? `Cloud API fallback: ${res.providerError}`
            : 'Open the WhatsApp link below to send your formatted preview.'
        );
      }
    } catch {
      setTestWaUrl(fallbackUrl);
      notify('info', 'WhatsApp Link Ready', 'Open the WhatsApp link below to test the template.');
    } finally {
      setTesting(false);
    }
  };

  const activeMeta = TEMPLATE_META.find((t) => t.key === activeTemplateKey) || TEMPLATE_META[0];
  const envSuffix = (organization?.organizationId || 'ORG_ID')
    .replace(/[^a-zA-Z0-9]/g, '_')
    .toUpperCase();

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-4 max-w-5xl">
      {/* Delivery & Business Identity */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 text-emerald-600 dark:text-emerald-400 shrink-0">
              <MessageCircle className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                WhatsApp Business Settings &amp; Delivery
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Each business configures its own sender number, calling code, delivery mode, and message templates.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] hover:border-emerald-400 text-[#172033] dark:text-slate-100 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Meta Setup Guide
            </button>
            {canManage && (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs whitespace-nowrap transition-colors disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save WhatsApp Settings'}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
              Default Calling Code
            </label>
            <input
              type="text"
              maxLength={4}
              disabled={!canManage}
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value.replace(/\D/g, ''))}
              placeholder="233"
              className="w-full px-3.5 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
              Business WhatsApp Phone
            </label>
            <input
              type="text"
              maxLength={32}
              disabled={!canManage}
              value={businessPhone}
              onChange={(e) => setBusinessPhone(e.target.value)}
              placeholder="+233244123456"
              className="w-full px-3.5 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
              Delivery Mode
            </label>
            <select
              disabled={!canManage}
              value={sendMode}
              onChange={(e) =>
                setSendMode(e.target.value === 'cloud_api' ? 'cloud_api' : 'wa_me')
              }
              className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="wa_me">One-Click wa.me Chat</option>
              <option value="cloud_api">Meta Cloud API (Auto-Send)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
              Meta Phone Number ID
            </label>
            <input
              type="text"
              maxLength={32}
              disabled={!canManage || sendMode !== 'cloud_api'}
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value.replace(/\D/g, ''))}
              placeholder="Optional (digits)"
              className="w-full px-3.5 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:opacity-50 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
            Default Receipt Footer Signature
          </label>
          <input
            type="text"
            maxLength={240}
            disabled={!canManage}
            value={receiptFooter}
            onChange={(e) => setReceiptFooter(e.target.value)}
            placeholder="Thank you for shopping with us! Present this message for warranty support."
            className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:border-[#2563EB]"
          />
        </div>

        {sendMode === 'cloud_api' && (
          <div className="flex flex-wrap items-start justify-between gap-3 p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/60 text-xs text-slate-700 dark:text-slate-200">
            <div className="flex items-start gap-2.5 flex-1 min-w-[220px]">
              <ShieldCheck className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold text-[#172033] dark:text-white">
                  Access Tokens stay on the server for security
                </p>
                <p>
                  Meta Cloud API uses <span className="font-mono">WHATSAPP_ACCESS_TOKEN_{envSuffix}</span> for this business (or falls back to the global <span className="font-mono">WHATSAPP_ACCESS_TOKEN</span>). If unavailable, messages gracefully fall back to <span className="font-mono">wa.me</span>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold shrink-0 cursor-pointer"
            >
              Open Setup Wizard
            </button>
          </div>
        )}
      </div>

      {/* Customizable Message Templates */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Message Templates
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Customize how receipts, quotes, storefront orders, and debt reminders look in WhatsApp.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TEMPLATE_META.map((meta) => (
              <button
                key={meta.key}
                type="button"
                onClick={() => setActiveTemplateKey(meta.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  activeTemplateKey === meta.key
                    ? 'bg-[#2563EB] text-white border-[#2563EB]'
                    : 'bg-[#F5F7FB] dark:bg-[#0B1320] text-slate-700 dark:text-slate-200 border-[#E2E8F0] dark:border-slate-700 hover:border-blue-400'
                }`}
              >
                {meta.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-600 dark:text-slate-300">{activeMeta.description}</p>
              {canManage && (
                <button
                  type="button"
                  onClick={handleResetActiveTemplate}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-[#2563EB] dark:hover:text-blue-400 shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Default
                </button>
              )}
            </div>

            <textarea
              ref={textareaRef}
              rows={12}
              maxLength={activeTemplateKey === 'debtReminder' ? 1500 : 2000}
              disabled={!canManage}
              value={currentTemplateValue}
              onChange={(e) => setCurrentTemplateValue(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs font-mono leading-relaxed border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:border-[#2563EB]"
            />

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Click a variable to insert:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {WHATSAPP_TEMPLATE_VARIABLES[activeTemplateKey].map((variable) => (
                  <button
                    key={variable}
                    type="button"
                    disabled={!canManage}
                    onClick={() => handleInsertVariable(variable)}
                    className="px-2 py-0.5 rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-[11px] font-mono text-slate-700 dark:text-slate-200 disabled:opacity-50"
                  >
                    {`{{${variable}}}`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col gap-3">
            <div className="flex-1 rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-[#0B1320] p-4 flex flex-col">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-2">
                Live WhatsApp Preview
              </p>
              <pre className="flex-1 whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#172033] dark:text-slate-200 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-lg p-3 overflow-y-auto max-h-72">
                {samplePreview}
              </pre>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-3 space-y-2">
              <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                Test this template
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder={businessPhone || `0244123456 or +${countryCode || '233'}...`}
                  className="flex-1 min-w-0 px-3 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#111C2E] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => void handleTestSend()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {testing ? 'Sending...' : 'Test'}
                </button>
              </div>
              {testWaUrl && (
                <a
                  href={testWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open WhatsApp Chat Preview
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
      <WhatsAppSetupWizardModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        envSuffix={envSuffix}
        businessName={organization?.businessName || 'Your Business'}
        initialPhoneNumberId={phoneNumberId}
        canManage={canManage}
        onApplyPhoneNumberId={(nextPhoneId, switchToCloudApi) => {
          if (switchToCloudApi) setSendMode('cloud_api');
          if (nextPhoneId) setPhoneNumberId(nextPhoneId);
          notify(
            'info',
            'Settings Updated',
            'Click "Save WhatsApp Settings" to save your Cloud API preferences.'
          );
        }}
      />
    </form>
  );
}
