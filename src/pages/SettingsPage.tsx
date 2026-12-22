import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  EyeOff,
  ImagePlus,
  MessageCircle,
  RefreshCw,
  Save,
  Server,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { BarcodePrintTab } from '../components/BarcodePrintTab';
import { RestaurantSettingsTab } from '../components/RestaurantSettingsTab';
import { WhatsAppSettingsTab } from '../components/WhatsAppSettingsTab';
import { PageHeader } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { fromMinorUnits, toMinorUnits } from '../lib/money';
import { hashSupervisorPin } from '../lib/pinHash';
import {
  DEFAULT_RECEIPT_VISIBLE_FIELDS,
  RECEIPT_FIELD_OPTIONS,
} from '../lib/receiptConfig';
import { sanitizeImageSrc } from '../lib/url';
import { apiRequest } from '../services/auditService';
import { updateOrganization, updateSystemSettings } from '../services/orgService';
import type { ReceiptFieldKey, SinglePaymentMethod, TaxCategory, TaxDisplayMode } from '../types/pos';

interface ArchStage {
  stage: number;
  name: string;
  status: string;
}

interface ArchService {
  key: string;
  name: string;
  active: boolean;
  detail: string;
}

export default function SettingsPage() {
  const { organization, systemSettings, userProfile, hasPermission } = useAuth();
  const { hasFeature, entitlements, entitlementsLoading, isPlatformAdmin } = useEntitlements();
  const { notify } = useToast();

  const isReadOnlySubscription = Boolean(
    !entitlementsLoading && entitlements && !entitlements.isOperational
  );
  const canManage = hasPermission('settings.manage') && !isReadOnlySubscription;
  const loyaltyPlanEnabled = hasFeature('loyalty_credit');
  const accountingPlanEnabled = hasFeature('accounting_hr_assets');

  const [searchParams] = useSearchParams();
  const resolveSettingsTab = (
    raw: string | null
  ): 'org' | 'pos' | 'restaurant' | 'whatsapp' | 'barcode' | 'architecture' => {
    if (
      raw === 'pos' ||
      raw === 'restaurant' ||
      raw === 'whatsapp' ||
      raw === 'barcode' ||
      raw === 'architecture'
    ) {
      return raw;
    }
    return 'org';
  };
  const [tab, setTab] = useState<'org' | 'pos' | 'restaurant' | 'whatsapp' | 'barcode' | 'architecture'>(() =>
    resolveSettingsTab(searchParams.get('tab'))
  );
  useEffect(() => {
    const param = searchParams.get('tab');
    if (param) {
      setTab(resolveSettingsTab(param));
    }
  }, [searchParams]);
  const [saving, setSaving] = useState(false);

  // Organization settings
  const [businessName, setBusinessName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [logoPreviewError, setLogoPreviewError] = useState(false);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [currency, setCurrency] = useState('GHS');
  const [currencySymbol, setCurrencySymbol] = useState('GH₵');
  const [taxRatePct, setTaxRatePct] = useState('15');
  const [taxLabel, setTaxLabel] = useState('VAT');
  const [defaultTaxCategory, setDefaultTaxCategory] = useState<TaxCategory>('standard');
  const [allowNegativeInventory, setAllowNegativeInventory] = useState(false);

  // System / POS settings
  const [receiptHeader, setReceiptHeader] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');
  const [returnPolicy, setReturnPolicy] = useState('');
  const [receiptVisibleFields, setReceiptVisibleFields] = useState<ReceiptFieldKey[]>(
    DEFAULT_RECEIPT_VISIBLE_FIELDS
  );
  const [paymentMethods, setPaymentMethods] = useState<SinglePaymentMethod[]>([
    'cash',
    'mobile_money',
    'card',
    'bank_transfer',
  ]);
  const [maxCashierDiscountPct, setMaxCashierDiscountPct] = useState('10');
  const [expenseApprovalLimitStr, setExpenseApprovalLimitStr] = useState('500.00');
  const [refundWindowDays, setRefundWindowDays] = useState('7');
  const [lowStockNotificationsEnabled, setLowStockNotificationsEnabled] = useState(true);
  const [taxIncludedInPrice, setTaxIncludedInPrice] = useState(false);
  const [taxDisplayMode, setTaxDisplayMode] = useState<TaxDisplayMode>('amount');
  const [whatsappDefaultCountryCode, setWhatsappDefaultCountryCode] = useState('233');
  const [whatsappReceiptFooter, setWhatsappReceiptFooter] = useState('');
  const [supervisorPinInput, setSupervisorPinInput] = useState('');
  const [clearSupervisorPin, setClearSupervisorPin] = useState(false);
  const [loyaltyEarnPctStr, setLoyaltyEarnPctStr] = useState('2');
  const [loyaltyPointValueStr, setLoyaltyPointValueStr] = useState('0.10');
  const [autoPostAccounting, setAutoPostAccounting] = useState(false);
  const [blindCloseEnabled, setBlindCloseEnabled] = useState(false);

  // Architecture status from Express backend
  const [archStages, setArchStages] = useState<ArchStage[]>([]);
  const [archServices, setArchServices] = useState<ArchService[]>([]);
  const [archMeta, setArchMeta] = useState<{
    database?: string;
    authentication?: string;
    monetaryModel?: string;
  } | null>(null);
  const [archLoading, setArchLoading] = useState(false);
  const [archError, setArchError] = useState<string | null>(null);

  useEffect(() => {
    if (!organization) return;
    setBusinessName(organization.businessName);
    setRegistrationNumber(organization.registrationNumber || '');
    setLogoUrl(organization.logoUrl || '');
    setLogoPreviewError(false);
    setEmail(organization.email || '');
    setPhone(organization.phone || '');
    setAddress(organization.address || '');
    setCurrency(organization.currency);
    setCurrencySymbol(organization.currencySymbol);
    setTaxRatePct((organization.defaultTaxRateBps / 100).toString());
    setTaxLabel(organization.taxLabel || 'VAT');
    setDefaultTaxCategory(organization.defaultTaxCategory || 'standard');
    setAllowNegativeInventory(organization.allowNegativeInventory);
  }, [organization]);

  useEffect(() => {
    if (!systemSettings) return;
    setReceiptHeader(systemSettings.receiptHeader);
    setReceiptFooter(systemSettings.receiptFooter);
    setReturnPolicy(systemSettings.returnPolicy || '');
    setReceiptVisibleFields(
      systemSettings.receiptVisibleFields ?? DEFAULT_RECEIPT_VISIBLE_FIELDS
    );
    setPaymentMethods(systemSettings.supportedPaymentMethods);
    setMaxCashierDiscountPct(String(systemSettings.maxCashierDiscountPct));
    setExpenseApprovalLimitStr((systemSettings.expenseApprovalLimitMinor / 100).toFixed(2));
    setRefundWindowDays(String(systemSettings.refundWindowDays));
    setLowStockNotificationsEnabled(systemSettings.lowStockNotificationsEnabled);
    setTaxIncludedInPrice(Boolean(systemSettings.taxIncludedInPrice));
    setTaxDisplayMode(systemSettings.taxDisplayMode === 'percentage' ? 'percentage' : 'amount');
    setWhatsappDefaultCountryCode(systemSettings.whatsappDefaultCountryCode || '233');
    setWhatsappReceiptFooter(systemSettings.whatsappReceiptFooter || '');
    setSupervisorPinInput('');
    setClearSupervisorPin(false);
    setLoyaltyEarnPctStr(
      systemSettings.loyaltyEarnRateBps !== undefined
        ? (systemSettings.loyaltyEarnRateBps / 100).toString()
        : '2'
    );
    setLoyaltyPointValueStr(
      systemSettings.loyaltyPointValueMinor !== undefined
        ? fromMinorUnits(systemSettings.loyaltyPointValueMinor).toFixed(2)
        : '0.10'
    );
    setAutoPostAccounting(Boolean(systemSettings.autoPostAccounting));
    setBlindCloseEnabled(Boolean(systemSettings.blindCloseEnabled));
  }, [systemSettings]);

  const loadArchitecture = useCallback(async () => {
    setArchLoading(true);
    setArchError(null);
    try {
      const res = await apiRequest<{
        architecture: {
          database?: string;
          authentication?: string;
          monetaryModel?: string;
          stages?: ArchStage[];
          services?: ArchService[];
        };
      }>('/api/system/architecture');
      setArchStages(res.architecture?.stages || []);
      setArchServices(res.architecture?.services || []);
      setArchMeta({
        database: res.architecture?.database,
        authentication: res.architecture?.authentication,
        monetaryModel: res.architecture?.monetaryModel,
      });
    } catch (err) {
      setArchError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the backend architecture endpoint.'
      );
    } finally {
      setArchLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'architecture' && !entitlementsLoading && !isPlatformAdmin) {
      setTab('org');
      return;
    }
    if (tab !== 'architecture' || !isPlatformAdmin || !userProfile?.uid) return;
    void loadArchitecture();
  }, [tab, isPlatformAdmin, entitlementsLoading, userProfile?.uid, loadArchitecture]);

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      notify('error', 'Unsupported Image Format', 'Please upload a PNG, JPEG, or WebP logo file.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 220;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, targetW, targetH);

        let encoded = canvas.toDataURL('image/png');
        if (encoded.length > 60000) {
          encoded = canvas.toDataURL('image/webp', 0.85);
        }
        if (encoded.length > 60000) {
          encoded = canvas.toDataURL('image/jpeg', 0.82);
        }
        if (encoded.length > 64000) {
          notify(
            'error',
            'Logo Too Large',
            'Even after compression the image exceeds 64KB. Please choose a simpler logo image.'
          );
          return;
        }
        setLogoUrl(encoded);
        setLogoPreviewError(false);
        notify('info', 'Logo Ready', 'Click "Save Organization Settings" to publish your logo.');
      };
      img.onerror = () => {
        notify('error', 'Invalid Image', 'Could not decode the selected image file.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !canManage) return;
    const taxBps = Math.max(0, Math.min(5000, Math.round(Number.parseFloat(taxRatePct || '0') * 100)));

    setSaving(true);
    try {
      await updateOrganization(organization.organizationId, {
        businessName: businessName.trim(),
        registrationNumber: registrationNumber.trim(),
        logoUrl: logoUrl.trim(),
        email: email.trim(),
        phone: phone.trim(),
        address: address.trim(),
        currency: currency.trim().toUpperCase(),
        currencySymbol: currencySymbol.trim(),
        defaultTaxRateBps: taxBps,
        taxLabel: taxLabel.trim() || 'VAT',
        defaultTaxCategory,
        allowNegativeInventory,
      });

      if (
        systemSettings &&
        (Boolean(systemSettings.taxIncludedInPrice) !== taxIncludedInPrice ||
          (systemSettings.taxDisplayMode || 'amount') !== taxDisplayMode)
      ) {
        await updateSystemSettings(systemSettings.settingId, organization.organizationId, {
          receiptHeader: (receiptHeader.trim() || `${businessName.trim() || organization.businessName} Receipt`).slice(0, 300),
          receiptFooter: (receiptFooter.trim() || 'Thank you for your business.').slice(0, 300),
          returnPolicy: returnPolicy.trim().slice(0, 400) || undefined,
          receiptVisibleFields,
          supportedPaymentMethods: paymentMethods,
          maxCashierDiscountPct: Math.max(0, Math.min(100, Math.round(Number(maxCashierDiscountPct) || 0))),
          expenseApprovalLimitMinor: Math.max(0, Math.round(toMinorUnits(expenseApprovalLimitStr))),
          refundWindowDays: Math.max(0, Math.min(365, Math.round(Number(refundWindowDays) || 7))),
          lowStockNotificationsEnabled,
          taxIncludedInPrice,
          taxDisplayMode,
        });
      }

      notify('success', 'Organization Settings Saved', 'Logo, tax, currency, and inventory rules updated.');
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const toggleMethod = (method: SinglePaymentMethod) => {
    setPaymentMethods((prev) => {
      if (prev.includes(method)) {
        if (prev.length === 1) return prev;
        return prev.filter((m) => m !== method);
      }
      return [...prev, method];
    });
  };

  const toggleReceiptField = (fieldKey: ReceiptFieldKey) => {
    setReceiptVisibleFields((prev) =>
      prev.includes(fieldKey)
        ? prev.filter((k) => k !== fieldKey)
        : [...prev, fieldKey]
    );
  };

  const handleSavePosSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !systemSettings || !canManage) return;
    if (supervisorPinInput.trim() && supervisorPinInput.trim().length < 4) {
      notify('error', 'PIN Too Short', 'Supervisor Override PIN must be at least 4 digits/characters.');
      return;
    }
    setSaving(true);
    try {
      let nextPinHash: string | undefined;
      if (clearSupervisorPin) {
        nextPinHash = '';
      } else if (supervisorPinInput.trim()) {
        nextPinHash = await hashSupervisorPin(organization.organizationId, supervisorPinInput.trim());
      }

      const loyaltyEarnRateBps = loyaltyPlanEnabled
        ? Math.max(
            0,
            Math.min(5000, Math.round((Number.parseFloat(loyaltyEarnPctStr || '0') || 0) * 100))
          )
        : (systemSettings.loyaltyEarnRateBps ?? 200);
      const loyaltyPointValueMinor = loyaltyPlanEnabled
        ? Math.max(0, toMinorUnits(loyaltyPointValueStr || '0'))
        : (systemSettings.loyaltyPointValueMinor ?? 10);
      const nextAutoPostAccounting = accountingPlanEnabled
        ? autoPostAccounting
        : Boolean(systemSettings.autoPostAccounting);

      await updateSystemSettings(systemSettings.settingId, organization.organizationId, {
        receiptHeader: (receiptHeader.trim() || `${organization.businessName} Receipt`).slice(0, 300),
        receiptFooter: (receiptFooter.trim() || 'Thank you for your business.').slice(0, 300),
        returnPolicy: returnPolicy.trim().slice(0, 400) || '',
        receiptVisibleFields,
        supportedPaymentMethods: paymentMethods,
        maxCashierDiscountPct: Math.max(0, Math.min(100, Math.round(Number(maxCashierDiscountPct) || 0))),
        expenseApprovalLimitMinor: Math.max(0, Math.round(toMinorUnits(expenseApprovalLimitStr))),
        refundWindowDays: Math.max(0, Math.min(365, Math.round(Number(refundWindowDays) || 7))),
        lowStockNotificationsEnabled,
        taxIncludedInPrice,
        taxDisplayMode,
        whatsappDefaultCountryCode: whatsappDefaultCountryCode.replace(/\D/g, '') || '233',
        whatsappReceiptFooter: whatsappReceiptFooter.trim(),
        ...(nextPinHash !== undefined ? { supervisorOverridePinHash: nextPinHash } : {}),
        loyaltyEarnRateBps,
        loyaltyPointValueMinor,
        autoPostAccounting: nextAutoPostAccounting,
        blindCloseEnabled,
      });
      setSupervisorPinInput('');
      setClearSupervisorPin(false);
      notify(
        'success',
        'System Policies Saved',
        'Tax mode, override PIN, loyalty rules, and limits updated.'
      );
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save policies.');
    } finally {
      setSaving(false);
    }
  };

  const safePreviewLogo = sanitizeImageSrc(logoUrl);

  return (
    <div className="space-y-4">
      <PageHeader
        title="System Settings"
        subtitle="Manage organization profile, tax & currency rules, receipt policies, and deployment readiness."
        breadcrumb="Administration / Settings"
      />

      {isReadOnlySubscription && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          Settings are currently read-only because this workspace subscription is inactive or suspended. Renew or reactivate your plan in Plan &amp; Billing to save changes.
        </div>
      )}

      <div className="border-b border-[#E2E8F0] dark:border-slate-800 overflow-x-auto">
        <nav className="flex items-center gap-1 min-w-max" aria-label="Settings sections">
          <button
            type="button"
            onClick={() => setTab('org')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              tab === 'org'
                ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white hover:border-[#E2E8F0] dark:hover:border-slate-700'
            }`}
          >
            Organization &amp; Tax
          </button>
          <button
            type="button"
            onClick={() => setTab('pos')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              tab === 'pos'
                ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white hover:border-[#E2E8F0] dark:hover:border-slate-700'
            }`}
          >
            Receipt, Payment &amp; Limits
          </button>
          <button
            type="button"
            onClick={() => setTab('restaurant')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              tab === 'restaurant'
                ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white hover:border-[#E2E8F0] dark:hover:border-slate-700'
            }`}
          >
            Restaurant &amp; Printers
          </button>
          <button
            type="button"
            onClick={() => setTab('whatsapp')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              tab === 'whatsapp'
                ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white hover:border-[#E2E8F0] dark:hover:border-slate-700'
            }`}
          >
            WhatsApp Messaging
          </button>
          <button
            type="button"
            onClick={() => setTab('barcode')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              tab === 'barcode'
                ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white hover:border-[#E2E8F0] dark:hover:border-slate-700'
            }`}
          >
            Barcode Print Generation
          </button>
          {isPlatformAdmin && (
            <button
              type="button"
              onClick={() => setTab('architecture')}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'architecture'
                  ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white hover:border-[#E2E8F0] dark:hover:border-slate-700'
              }`}
            >
              Architecture &amp; Readiness
            </button>
          )}
        </nav>
      </div>

      {tab === 'org' && (
        <form
          onSubmit={(e) => void handleSaveOrg(e)}
          className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 max-w-4xl space-y-4"
        >
          <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 text-[#2563EB] dark:text-blue-400 shrink-0">
              <SettingsIcon className="w-4 h-4" />
            </span>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Business Identity, Logo &amp; Financial Rules
            </h3>
          </div>

          {/* Organization Logo Upload & URL */}
          <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] p-3.5 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="w-14 h-14 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] flex items-center justify-center overflow-hidden shrink-0">
              {safePreviewLogo && !logoPreviewError ? (
                <img
                  src={safePreviewLogo}
                  alt={businessName || 'Organization Logo'}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoPreviewError(true)}
                  className="w-full h-full object-contain p-1"
                />
              ) : (
                <Building2 className="w-6 h-6 text-[#2563EB] dark:text-blue-400" />
              )}
            </div>
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">Organization Logo</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Shown in the workspace sidebar, printed sales receipts, and closing reports.
                  </p>
                </div>
                {canManage && (
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap">
                      <ImagePlus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      Upload Logo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleLogoFileChange}
                        className="sr-only"
                      />
                    </label>
                    {logoUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setLogoUrl('');
                          setLogoPreviewError(false);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-white dark:bg-[#0B1320] text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    )}
                  </div>
                )}
              </div>
              <input
                type="text"
                disabled={!canManage}
                value={logoUrl.startsWith('data:') ? '' : logoUrl}
                onChange={(e) => {
                  setLogoUrl(e.target.value);
                  setLogoPreviewError(false);
                }}
                placeholder={
                  logoUrl.startsWith('data:')
                    ? 'Uploaded image ready (or paste an https:// image URL to replace)'
                    : 'Or paste a public https:// logo image URL...'
                }
                className="w-full px-3.5 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Business Name *
              </label>
              <input
                type="text"
                required
                disabled={!canManage}
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Registration / TIN
              </label>
              <input
                type="text"
                disabled={!canManage}
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Email</label>
              <input
                type="email"
                disabled={!canManage}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Phone</label>
              <input
                type="text"
                disabled={!canManage}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Head Office Address
              </label>
              <input
                type="text"
                disabled={!canManage}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Currency Code</label>
              <input
                type="text"
                required
                disabled={!canManage}
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Symbol</label>
              <input
                type="text"
                required
                disabled={!canManage}
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Tax Rate (%)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="50"
                disabled={!canManage}
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono tabular-nums bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Tax Label</label>
              <input
                type="text"
                disabled={!canManage}
                value={taxLabel}
                onChange={(e) => setTaxLabel(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[#2563EB]/25 dark:border-blue-800/60 bg-[#EFF6FF]/45 dark:bg-blue-950/30 p-3.5 space-y-1.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <label className="block text-xs font-semibold text-[#172033] dark:text-white">
                  Tax Category (Storewide · Highest Priority)
                </label>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Affects all products across POS and receipts by default unless a product explicitly overrides it on the Add/Edit Product page.
                </p>
              </div>
              <select
                disabled={!canManage}
                value={defaultTaxCategory}
                onChange={(e) => setDefaultTaxCategory(e.target.value as TaxCategory)}
                className="sm:w-56 px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 shrink-0 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="standard">Standard Tax ({taxRatePct || '0'}% {taxLabel || 'VAT'})</option>
                <option value="exempt">Tax Exempt (0%)</option>
                <option value="zero">Zero-Rated (0%)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2.5 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={taxIncludedInPrice}
                onChange={(e) => setTaxIncludedInPrice(e.target.checked)}
                className="mt-0.5 rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
              />
              <span>
                <span className="font-semibold text-[#172033] dark:text-slate-100 block">
                  Deduct tax from actual product price (Tax-Inclusive Pricing)
                </span>
                <span className="text-[11px] text-slate-600 dark:text-slate-400">
                  When checked, {taxLabel || 'VAT'} ({taxRatePct || '0'}%) is extracted from the selling price instead of added at checkout.
                </span>
              </span>
            </label>

            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] p-3.5 space-y-2">
              <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                Receipt &amp; Checkout Tax Display Format
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-start gap-2 p-2.5 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs cursor-pointer">
                  <input
                    type="radio"
                    name="org-tax-display-mode"
                    disabled={!canManage}
                    checked={taxDisplayMode === 'amount'}
                    onChange={() => setTaxDisplayMode('amount')}
                    className="mt-0.5 text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span>
                    <span className="font-semibold text-[#172033] dark:text-slate-100 block">Display Tax Amount</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      e.g. {taxLabel || 'VAT'}: {currencySymbol || 'GH₵'}15.00
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 p-2.5 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs cursor-pointer">
                  <input
                    type="radio"
                    name="org-tax-display-mode"
                    disabled={!canManage}
                    checked={taxDisplayMode === 'percentage'}
                    onChange={() => setTaxDisplayMode('percentage')}
                    className="mt-0.5 text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span>
                    <span className="font-semibold text-[#172033] dark:text-slate-100 block">
                      Display Tax Rate Percentage Only
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      e.g. {taxLabel || 'VAT'}: {taxRatePct || '0'}%
                    </span>
                  </span>
                </label>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={allowNegativeInventory}
                onChange={(e) => setAllowNegativeInventory(e.target.checked)}
                className="rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
              />
              <span>Allow Negative Inventory on POS Checkout (off by default to prevent overselling)</span>
            </label>
          </div>

          {canManage && (
            <div className="pt-3 border-t border-[#E2E8F0] dark:border-slate-800 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs whitespace-nowrap transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Organization Settings'}
              </button>
            </div>
          )}
        </form>
      )}

      {tab === 'pos' && (
        <form
          onSubmit={(e) => void handleSavePosSettings(e)}
          className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 max-w-4xl space-y-4"
        >
          <h3 className="text-sm font-bold text-[#172033] dark:text-white border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
            Receipt Templates, Payment Methods &amp; Approval Controls
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Receipt Header
              </label>
              <input
                type="text"
                disabled={!canManage}
                value={receiptHeader}
                onChange={(e) => setReceiptHeader(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Receipt Footer
              </label>
              <input
                type="text"
                disabled={!canManage}
                value={receiptFooter}
                onChange={(e) => setReceiptFooter(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
              Return &amp; Refund Policy
            </label>
            <textarea
              rows={2}
              disabled={!canManage}
              value={returnPolicy}
              onChange={(e) => setReturnPolicy(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
            />
          </div>

          <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="block text-xs font-semibold text-[#172033] dark:text-slate-100">
                  Records Shown on Order Receipt
                </label>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Choose details included on printed thermal/A4 receipts and receipt PDFs.
                </p>
              </div>
              {canManage && (
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setReceiptVisibleFields(RECEIPT_FIELD_OPTIONS.map((o) => o.key))
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptVisibleFields(DEFAULT_RECEIPT_VISIBLE_FIELDS)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                  >
                    Reset Default
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {RECEIPT_FIELD_OPTIONS.map((opt) => (
                <label
                  key={opt.key}
                  className="flex items-start gap-2 p-2.5 border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320]/60 rounded-xl text-xs cursor-pointer hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/60 transition-colors"
                >
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={receiptVisibleFields.includes(opt.key)}
                    onChange={() => toggleReceiptField(opt.key)}
                    className="mt-0.5 rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span className="min-w-0">
                    <span className="block font-semibold text-[#172033] dark:text-slate-100 leading-tight">{opt.label}</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">{opt.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
            <label className="block text-xs font-semibold text-[#172033] dark:text-slate-100 mb-1.5">
              Supported Payment Methods
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  ['cash', 'Cash'],
                  ['mobile_money', 'Mobile Money'],
                  ['card', 'Card'],
                  ['bank_transfer', 'Bank Transfer'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-2 px-3 py-2 border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320]/60 rounded-xl text-xs font-medium text-[#172033] dark:text-slate-200 cursor-pointer hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/60 transition-colors"
                >
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={paymentMethods.includes(key)}
                    onChange={() => toggleMethod(key)}
                    className="rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Mobile Money, Card, and Bank Transfer confirm manually at the register until live gateway credentials are configured.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Max Cashier Discount (%)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                disabled={!canManage}
                value={maxCashierDiscountPct}
                onChange={(e) => setMaxCashierDiscountPct(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono tabular-nums bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Expense Approval Limit ({organization?.currency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                disabled={!canManage}
                value={expenseApprovalLimitStr}
                onChange={(e) => setExpenseApprovalLimitStr(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono tabular-nums bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Refund Window (Days)
              </label>
              <input
                type="number"
                min={0}
                max={365}
                disabled={!canManage}
                value={refundWindowDays}
                onChange={(e) => setRefundWindowDays(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono tabular-nums bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
          </div>

          <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3 space-y-2.5">
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] text-xs text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={taxIncludedInPrice}
                onChange={(e) => setTaxIncludedInPrice(e.target.checked)}
                className="mt-0.5 rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
              />
              <span>
                <span className="font-semibold text-[#172033] dark:text-slate-100 block">
                  Deduct Tax From Actual Product Price (Tax-Inclusive Mode)
                </span>
                <span className="block text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  Checked: selling price already includes {taxLabel || 'VAT'} ({taxRatePct || '0'}%). Unchecked: tax is added on top at checkout.
                </span>
              </span>
            </label>

            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] p-3 space-y-2">
              <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                Tax Display Mode on POS Checkout, Receipts &amp; Closing Reports
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-start gap-2 p-2.5 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs cursor-pointer">
                  <input
                    type="radio"
                    name="pos-tax-display-mode"
                    disabled={!canManage}
                    checked={taxDisplayMode === 'amount'}
                    onChange={() => setTaxDisplayMode('amount')}
                    className="mt-0.5 text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span>
                    <span className="font-semibold text-[#172033] dark:text-slate-100 block">
                      Show Tax Rate Amount
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      Calculated currency amount ({currencySymbol || 'GH₵'}15.00)
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 p-2.5 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs cursor-pointer">
                  <input
                    type="radio"
                    name="pos-tax-display-mode"
                    disabled={!canManage}
                    checked={taxDisplayMode === 'percentage'}
                    onChange={() => setTaxDisplayMode('percentage')}
                    className="mt-0.5 text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span>
                    <span className="font-semibold text-[#172033] dark:text-slate-100 block">
                      Show Tax Rate Percentage Only
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      Configured rate percentage ({taxRatePct || '0'}%)
                    </span>
                  </span>
                </label>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={lowStockNotificationsEnabled}
                onChange={(e) => setLowStockNotificationsEnabled(e.target.checked)}
                className="rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
              />
              <span>Emit Low-Stock Notifications Automatically on Checkout &amp; Adjustments</span>
            </label>

            <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 text-xs text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={blindCloseEnabled}
                onChange={(e) => setBlindCloseEnabled(e.target.checked)}
                className="mt-0.5 rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
              />
              <span className="flex-1 min-w-0">
                <span className="font-semibold text-[#172033] dark:text-slate-100 inline-flex items-center gap-1.5">
                  <EyeOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  Blind Close Mode (All Cashier Counters)
                </span>
                <span className="block text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                  When checked, expected cash drawer balances, live cash sales totals, and estimated variance are hidden on all POS Terminal counters, Cash Register drawers, and cashier dashboards until the cashier submits their physical closing count.
                </span>
              </span>
            </label>
          </div>

          <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                Supervisor PIN Override, Loyalty Rewards &amp; Automated Accounting
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Supervisor Override PIN{' '}
                  <span className="text-[11px] font-normal text-slate-500">
                    ({systemSettings?.supervisorOverridePinHash && !clearSupervisorPin ? 'Configured' : 'Not set'})
                  </span>
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="password"
                    inputMode="numeric"
                    disabled={!canManage || clearSupervisorPin}
                    value={supervisorPinInput}
                    onChange={(e) => setSupervisorPinInput(e.target.value)}
                    placeholder={systemSettings?.supervisorOverridePinHash ? 'Enter new PIN to replace' : 'Set 4-8 digit PIN'}
                    maxLength={20}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
                  />
                  {canManage && systemSettings?.supervisorOverridePinHash && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearSupervisorPin((v) => !v);
                        setSupervisorPinInput('');
                      }}
                      className={`px-2.5 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap ${
                        clearSupervisorPin
                          ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                          : 'border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-[#F5F7FB]'
                      }`}
                    >
                      {clearSupervisorPin ? 'Undo' : 'Clear'}
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Unlocks discounts above {maxCashierDiscountPct}% and customer credit-limit overrides at POS. Stored as salted SHA-256 hash.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Loyalty Earn Rate (% of Spend)
                  {!loyaltyPlanEnabled && (
                    <span className="ml-1.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                      (Pro+)
                    </span>
                  )}
                </label>
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  max="50"
                  disabled={!canManage || !loyaltyPlanEnabled}
                  value={loyaltyEarnPctStr}
                  onChange={(e) => setLoyaltyEarnPctStr(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono tabular-nums bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 disabled:opacity-60 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  {loyaltyPlanEnabled
                    ? 'Set 0% to pause earning points.'
                    : 'Upgrade to Professional+ to configure loyalty points earning.'}
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Value per Loyalty Point ({currencySymbol})
                  {!loyaltyPlanEnabled && (
                    <span className="ml-1.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                      (Pro+)
                    </span>
                  )}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={!canManage || !loyaltyPlanEnabled}
                  value={loyaltyPointValueStr}
                  onChange={(e) => setLoyaltyPointValueStr(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono tabular-nums bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 disabled:opacity-60 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  {loyaltyPlanEnabled
                    ? 'Discount granted per redeemed point.'
                    : 'Upgrade to Professional+ to configure loyalty point redemptions.'}
                </p>
              </div>
            </div>

            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] text-xs text-slate-800 dark:text-slate-200 ${
                canManage && accountingPlanEnabled ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'
              }`}
            >
              <input
                type="checkbox"
                disabled={!canManage || !accountingPlanEnabled}
                checked={autoPostAccounting}
                onChange={(e) => setAutoPostAccounting(e.target.checked)}
                className="mt-0.5 rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
              />
              <span>
                <span className="font-semibold text-[#172033] dark:text-slate-100 block">
                  Auto-Sync Operational Journals in Accounting Workspace
                  {!accountingPlanEnabled && (
                    <span className="ml-1.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                      (Enterprise+)
                    </span>
                  )}
                </span>
                <span className="block text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  Automatically posts balanced double-entry journals for completed sales, approved expenses, received POs, and paid payroll when opening Accounting.
                </span>
              </span>
            </label>
          </div>

          {canManage && (
            <div className="pt-3 border-t border-[#E2E8F0] dark:border-slate-800 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs whitespace-nowrap transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save System Policies'}
              </button>
            </div>
          )}
        </form>
      )}

      {tab === 'whatsapp' && <WhatsAppSettingsTab canManage={canManage} />}

      {tab === 'restaurant' && <RestaurantSettingsTab canManage={canManage} />}

      {tab === 'barcode' && <BarcodePrintTab />}

      {tab === 'architecture' && isPlatformAdmin && (() => {
        const workspaceModules: ArchService[] = [
          {
            key: 'restaurant',
            name: 'Restaurant Mode',
            active: Boolean(systemSettings?.restaurantModuleEnabled),
            detail: systemSettings?.restaurantModuleEnabled
              ? 'Dine-in, takeaway & delivery workflows active'
              : 'Enable in Settings → Restaurant & Printers',
          },
          {
            key: 'kds',
            name: 'Kitchen & Bar Display (KDS)',
            active: Boolean(
              systemSettings?.restaurantModuleEnabled && systemSettings?.restaurantKdsEnabled
            ),
            detail:
              systemSettings?.restaurantModuleEnabled && systemSettings?.restaurantKdsEnabled
                ? 'Active in sidebar and ready for kitchen tickets'
                : 'Requires Restaurant Mode + KDS toggle',
          },
          {
            key: 'table_map',
            name: 'Table Map & Tips',
            active: Boolean(
              systemSettings?.restaurantModuleEnabled &&
                systemSettings?.restaurantOrderDetailsEnabled
            ),
            detail:
              systemSettings?.restaurantModuleEnabled &&
              systemSettings?.restaurantOrderDetailsEnabled
                ? 'Linked with dining table setup'
                : 'Requires Restaurant Mode + Tables & Order Details',
          },
          {
            key: 'blind_close',
            name: 'Blind Register Close',
            active: Boolean(systemSettings?.blindCloseEnabled),
            detail: systemSettings?.blindCloseEnabled
              ? 'Cashiers enter counted cash blind'
              : 'Standard open count enabled',
          },
          {
            key: 'auto_accounting',
            name: 'Auto-Post Accounting Ledger',
            active: Boolean(accountingPlanEnabled && systemSettings?.autoPostAccounting),
            detail: !accountingPlanEnabled
              ? 'Not included in current plan'
              : systemSettings?.autoPostAccounting
                ? 'Sales & expenses post automatically'
                : 'Manual ledger posting mode',
          },
          {
            key: 'loyalty',
            name: 'Loyalty & Store Credit',
            active: Boolean(loyaltyPlanEnabled),
            detail: loyaltyPlanEnabled
              ? 'Points earning & redemption ready'
              : 'Not included in current plan',
          },
          {
            key: 'whatsapp_mode',
            name: 'WhatsApp Delivery Mode',
            active: systemSettings?.whatsappSendMode === 'cloud_api',
            detail:
              systemSettings?.whatsappSendMode === 'cloud_api'
                ? 'Meta Cloud API auto-send enabled'
                : 'One-click wa.me chat mode active',
          },
          {
            key: 'low_stock',
            name: 'Low-Stock Notifications',
            active: Boolean(systemSettings?.lowStockNotificationsEnabled),
            detail: systemSettings?.lowStockNotificationsEnabled
              ? 'Alerts enabled for reorder thresholds'
              : 'Low-stock alerts paused',
          },
        ];

        const allChecks = [...archServices, ...workspaceModules];
        const activeCount = allChecks.filter((c) => c.active).length;
        const inactiveCount = allChecks.length - activeCount;

        return (
          <div className="space-y-4 max-w-4xl">
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 text-[#2563EB] dark:text-blue-400 shrink-0">
                    <Server className="w-4 h-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                      Multi-Stage Architecture &amp; Deployment Readiness
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeCount} active ready · {inactiveCount} inactive / optional
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadArchitecture()}
                  disabled={archLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-[#172033] dark:text-slate-200 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${archLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {archLoading && archStages.length === 0 && (
                <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Loading architecture readiness status...
                </div>
              )}

              {archError && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 p-3.5 flex items-start justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Could not load backend readiness</p>
                      <p className="mt-0.5 opacity-90">{archError}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadArchitecture()}
                    className="px-2.5 py-1 rounded-lg bg-amber-200/70 dark:bg-amber-900/60 hover:bg-amber-200 dark:hover:bg-amber-800 font-semibold shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {archMeta &&
                (archMeta.database || archMeta.authentication || archMeta.monetaryModel) && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    {archMeta.database && (
                      <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                          Database
                        </p>
                        <p className="mt-1 font-medium text-[#172033] dark:text-slate-200">
                          {archMeta.database}
                        </p>
                      </div>
                    )}
                    {archMeta.authentication && (
                      <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                          Authentication
                        </p>
                        <p className="mt-1 font-medium text-[#172033] dark:text-slate-200">
                          {archMeta.authentication}
                        </p>
                      </div>
                    )}
                    {archMeta.monetaryModel && (
                      <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                          Monetary Model
                        </p>
                        <p className="mt-1 font-medium text-[#172033] dark:text-slate-200">
                          {archMeta.monetaryModel}
                        </p>
                      </div>
                    )}
                  </div>
                )}

              {archStages.length > 0 && (
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {archStages.map((s) => (
                    <div key={s.stage} className="py-2.5 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="text-xs font-medium text-[#172033] dark:text-slate-200">
                          Stage {s.stage}: {s.name}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400 uppercase shrink-0">
                        {s.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Active & Inactive Services / Modules Readiness */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                    Active &amp; Ready
                  </h4>
                  <span className="text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {activeCount}
                  </span>
                </div>
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {allChecks
                    .filter((item) => item.active)
                    .map((item) => (
                      <div key={item.key} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                              {item.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.detail}
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-emerald-700 dark:text-emerald-400 uppercase shrink-0">
                          ACTIVE
                        </span>
                      </div>
                    ))}
                </div>
              </div>

              <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Inactive / Optional
                  </h4>
                  <span className="text-[11px] font-mono font-bold text-slate-500 dark:text-slate-400">
                    {inactiveCount}
                  </span>
                </div>
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {allChecks
                    .filter((item) => !item.active)
                    .map((item) => (
                      <div key={item.key} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <AlertCircle className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#172033] dark:text-slate-200">
                              {item.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.detail}
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400 uppercase shrink-0">
                          INACTIVE
                        </span>
                      </div>
                    ))}
                  {inactiveCount === 0 && (
                    <p className="py-4 text-center text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                      All services and modules are active.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
