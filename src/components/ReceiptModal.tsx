import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MessageCircle,
  Printer,
  Send,
  Usb,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useCoreData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import {
  isWebSerialSupported,
  isWebUsbSupported,
  openCashDrawerEscPos,
  printEscPosReceipt,
  printLinesViaBrowser,
  type ThermalWidth,
} from '../lib/escposPrinter';
import { formatDateTime, formatMoney, formatTaxDisplayValue } from '../lib/money';
import {
  formatPaymentMethodLabel,
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
} from '../lib/paymentBreakdown';
import { PLATFORM_RECEIPT_ATTRIBUTION, resolveReceiptFields } from '../lib/receiptConfig';
import { buildTicketLinesFromTicket } from '../lib/restaurantRouting';
import { sanitizeImageSrc } from '../lib/url';
import {
  buildReceiptWhatsAppMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from '../lib/whatsapp';
import { apiRequest } from '../services/auditService';
import { downloadReceiptPdf, fetchSalePayments } from '../services/posService';
import { reprintOrderTicket } from '../services/restaurantService';
import type {
  Branch,
  OrderTicket,
  Organization,
  PaymentRecord,
  Sale,
  SaleItem,
  SystemSettings,
} from '../types/pos';
import { PrintOptionsModal } from './PrintOptionsModal';

interface ReceiptModalProps {
  open: boolean;
  onClose: () => void;
  organization: Organization | null;
  branch: Branch | null;
  settings: SystemSettings | null;
  sale: Sale | null;
  items: SaleItem[];
  customerPhone?: string;
}

export function ReceiptModal({
  open,
  onClose,
  organization,
  branch,
  settings,
  sale,
  items,
  customerPhone,
}: ReceiptModalProps) {
  const { customers, orderTickets, printers } = useCoreData();
  const { entitlements } = useEntitlements();
  const { notify } = useToast();
  const showPlatformAttribution = Boolean(entitlements.inTrial);
  const [printOpen, setPrintOpen] = useState(false);
  const [showWhatsAppPanel, setShowWhatsAppPanel] = useState(false);
  const [showThermalBar, setShowThermalBar] = useState(false);
  const [waPhoneInput, setWaPhoneInput] = useState('');
  const [waSending, setWaSending] = useState(false);
  const [waFallbackUrl, setWaFallbackUrl] = useState<string | null>(null);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [thermalWidth, setThermalWidth] = useState<ThermalWidth>('80mm');
  const [thermalTransport, setThermalTransport] = useState<'usb' | 'serial'>(() =>
    isWebUsbSupported() ? 'usb' : 'serial'
  );
  const [escPosBusy, setEscPosBusy] = useState(false);
  const [escPosError, setEscPosError] = useState<string | null>(null);
  const [reprintingTicketId, setReprintingTicketId] = useState<string | null>(null);
  const [fallbackPayments, setFallbackPayments] = useState<PaymentRecord[]>([]);
  const webUsbAvailable = isWebUsbSupported();
  const webSerialAvailable = isWebSerialSupported();

  // Fetch payments on demand for older split sales that don't yet carry paymentBreakdown
  useEffect(() => {
    if (!open || !sale?.saleId || !organization?.organizationId) {
      setFallbackPayments([]);
      return;
    }
    const hasEmbedded = Array.isArray(sale.paymentBreakdown) && sale.paymentBreakdown.length > 0;
    if (hasEmbedded || sale.paymentMethod !== 'split') {
      setFallbackPayments([]);
      return;
    }
    let active = true;
    void fetchSalePayments(sale.saleId, organization.organizationId).then((rows) => {
      if (active) setFallbackPayments(rows);
    });
    return () => {
      active = false;
    };
  }, [open, sale?.saleId, sale?.paymentMethod, sale?.paymentBreakdown, organization?.organizationId]);

  const effectiveBreakdown = useMemo(
    () => (sale ? getSalePaymentBreakdown(sale, fallbackPayments) : []),
    [sale, fallbackPayments]
  );

  const effectiveSale = useMemo<Sale | null>(() => {
    if (!sale) return null;
    if (Array.isArray(sale.paymentBreakdown) && sale.paymentBreakdown.length > 0) return sale;
    if (effectiveBreakdown.length > 1) {
      return { ...sale, paymentBreakdown: effectiveBreakdown };
    }
    return sale;
  }, [sale, effectiveBreakdown]);

  const saleTickets = useMemo(() => {
    if (!settings?.restaurantModuleEnabled || !sale?.saleId) return [];
    return orderTickets.filter((t) => t.saleId === sale.saleId);
  }, [settings?.restaurantModuleEnabled, sale?.saleId, orderTickets]);

  const handleReprintTicket = async (ticket: OrderTicket) => {
    setReprintingTicketId(ticket.ticketId);
    try {
      const queued = await reprintOrderTicket({ ticket, printers });
      if (queued > 0) {
        notify(
          'success',
          'Ticket Re-queued',
          `Sent ${ticket.ticketNumber} (${ticket.locationName}) to ${queued} printer(s).`
        );
      } else {
        printLinesViaBrowser({
          title: `${ticket.ticketNumber} - ${ticket.locationName}`,
          lines: buildTicketLinesFromTicket(ticket, thermalWidth),
          width: thermalWidth,
        });
      }
    } catch (err) {
      notify(
        'error',
        'Reprint Failed',
        err instanceof Error ? err.message : 'Unable to reprint station ticket.'
      );
    } finally {
      setReprintingTicketId(null);
    }
  };

  const matchedCustomerPhone = useMemo(() => {
    if (customerPhone) return customerPhone;
    if (!sale?.customerId) return '';
    return customers.find((c) => c.customerId === sale.customerId)?.phone || '';
  }, [customerPhone, sale?.customerId, customers]);

  useEffect(() => {
    if (open) {
      setWaPhoneInput(matchedCustomerPhone);
      setShowWhatsAppPanel(false);
      setShowThermalBar(false);
      setWaFallbackUrl(null);
      setCopiedMsg(false);
      setEscPosError(null);
    }
  }, [open, sale?.saleId, matchedCustomerPhone]);

  useEffect(() => {
    if (!open || printOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, printOpen, onClose]);

  if (!open || !sale || !organization) return null;
  const sym = organization.currencySymbol || 'GH₵';
  const rf = resolveReceiptFields(settings);
  const defaultCountryCode = settings?.whatsappDefaultCountryCode || '233';

  const receiptMessage = buildReceiptWhatsAppMessage({
    businessName: organization.businessName,
    branchName: branch ? branch.branchName : undefined,
    currencySymbol: sym,
    sale: effectiveSale || sale,
    items,
    footer: settings?.whatsappReceiptFooter || settings?.receiptFooter,
    businessPhone: settings?.whatsappBusinessPhone || organization.phone,
    template: settings?.whatsappReceiptTemplate,
  });

  const handleDispatchWhatsApp = async () => {
    const cleanPhone = sanitizeWhatsAppPhone(waPhoneInput, defaultCountryCode);
    if (!cleanPhone) {
      notify(
        'error',
        'Valid Phone Required',
        `Enter a recipient mobile number (e.g. 0244123456 or +${defaultCountryCode}244123456).`
      );
      return;
    }

    const directWaUrl = buildWhatsAppUrl(cleanPhone, receiptMessage);
    setWaSending(true);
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
          recipientPhone: cleanPhone,
          message: receiptMessage,
          sendMode: settings?.whatsappSendMode,
          ...(settings?.whatsappPhoneNumberId && settings.whatsappPhoneNumberId.length >= 6
            ? { phoneNumberId: settings.whatsappPhoneNumberId }
            : {}),
        }),
      });
      if (res.dispatched) {
        notify('success', 'WhatsApp Receipt Sent', `Delivered via Cloud API to +${cleanPhone}.`);
        setWaFallbackUrl(null);
      } else {
        setWaFallbackUrl(res.waUrl || directWaUrl);
        notify('info', 'WhatsApp Ready', 'Click "Open WhatsApp Chat" below to send the receipt.');
      }
    } catch {
      setWaFallbackUrl(directWaUrl);
      notify('info', 'WhatsApp Ready', 'Click "Open WhatsApp Chat" below to send the receipt.');
    } finally {
      setWaSending(false);
    }
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(receiptMessage);
      setCopiedMsg(true);
      notify('success', 'Receipt Text Copied', 'Digital receipt copied to clipboard.');
      window.setTimeout(() => setCopiedMsg(false), 2000);
    } catch {
      notify('error', 'Copy Failed', 'Clipboard permission is unavailable.');
    }
  };

  const handleDirectEscPosPrint = async (openDrawer = false) => {
    setEscPosError(null);
    setEscPosBusy(true);
    try {
      await printEscPosReceipt({
        organization,
        branch,
        settings,
        sale: effectiveSale || sale,
        items,
        width: thermalWidth,
        transport: thermalTransport,
        openDrawer,
        showPlatformAttribution,
      });
      notify(
        'success',
        'Thermal Receipt Sent',
        `Dispatched ${thermalWidth} ESC/POS print job via ${thermalTransport.toUpperCase()}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to print via ESC/POS hardware.';
      setEscPosError(msg);
      notify('error', 'ESC/POS Print Failed', msg);
    } finally {
      setEscPosBusy(false);
    }
  };

  const handleOpenCashDrawer = async () => {
    setEscPosError(null);
    setEscPosBusy(true);
    try {
      await openCashDrawerEscPos(thermalTransport);
      notify('success', 'Cash Drawer Triggered', 'Sent ESC/POS drawer kick pulse.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to open cash drawer.';
      setEscPosError(msg);
      notify('error', 'Drawer Kick Failed', msg);
    } finally {
      setEscPosBusy(false);
    }
  };

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#0B1320]/72 p-4"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-modal-title"
          className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 max-h-[92vh] my-auto flex flex-col shadow-[0_24px_64px_-20px_rgba(15,23,42,0.45)] overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Signature Navy Header */}
          <div className="no-print shrink-0 px-4 py-3 bg-gradient-to-r from-[#0F1F38] to-[#1E3352] text-white flex items-center justify-between gap-2 border-b border-white/10">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3
                  id="receipt-modal-title"
                  className="text-[13.5px] font-bold tracking-tight text-white truncate"
                >
                  Official Receipt
                </h3>
                <p className="text-[11px] text-slate-300 truncate tabular-nums">
                  {sale.transactionNumber}
                  {branch ? ` · ${branch.branchName}` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Clean Action Strip */}
          <div className="no-print shrink-0 px-4 py-2.5 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/50 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold text-white transition-colors whitespace-nowrap shadow-xs"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={() => {
                  void downloadReceiptPdf({
                    organization,
                    branch,
                    settings,
                    sale: effectiveSale || sale,
                    items,
                    showPlatformAttribution,
                  });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                PDF
              </button>
              <button
                type="button"
                onClick={() => setShowWhatsAppPanel((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors ${
                  showWhatsAppPanel
                    ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 text-[#15803D] dark:text-emerald-300'
                    : 'border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-emerald-400 text-[#334155] dark:text-slate-200'
                }`}
                title="Send digital receipt via WhatsApp"
              >
                <MessageCircle className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" />
                WhatsApp
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowThermalBar((v) => !v)}
              aria-expanded={showThermalBar}
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition-colors ${
                showThermalBar
                  ? 'border-[#0D9488] bg-teal-50 dark:bg-teal-950/50 text-[#0F766E] dark:text-teal-300'
                  : 'border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#0D9488] text-[#64748B] dark:text-slate-300'
              }`}
              title="Direct ESC/POS thermal printing & cash drawer"
            >
              <Usb className="w-3.5 h-3.5 text-[#0D9488]" />
              Thermal
            </button>
          </div>

          {/* Station Tickets Reprint Strip (Restaurant Module Only) */}
          {saleTickets.length > 0 && (
            <div className="no-print shrink-0 px-4 py-2 border-b border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/30 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-200 mr-1">
                <UtensilsCrossed className="w-3 h-3" />
                Station Tickets:
              </span>
              {saleTickets.map((t) => (
                <button
                  key={t.ticketId}
                  type="button"
                  disabled={reprintingTicketId === t.ticketId}
                  onClick={() => void handleReprintTicket(t)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-[10px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 disabled:opacity-50"
                >
                  <Printer className="w-2.5 h-2.5" />
                  Reprint {t.locationName} ({t.ticketNumber})
                </button>
              ))}
            </div>
          )}

          {/* Expandable Direct Thermal ESC/POS Bar */}
          {showThermalBar && (
            <div className="no-print shrink-0 px-4 py-2.5 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/70 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="font-semibold text-[#334155] dark:text-slate-200">ESC/POS</span>
                  <select
                    aria-label="Thermal paper width"
                    value={thermalWidth}
                    onChange={(e) => setThermalWidth(e.target.value as ThermalWidth)}
                    className="px-1.5 py-1 text-[11px] font-mono border border-[#DCE4F0] dark:border-slate-700 rounded-md bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100"
                  >
                    <option value="80mm">80mm</option>
                    <option value="58mm">58mm</option>
                  </select>
                  <select
                    aria-label="Thermal hardware transport"
                    value={thermalTransport}
                    onChange={(e) => setThermalTransport(e.target.value as 'usb' | 'serial')}
                    className="px-1.5 py-1 text-[11px] font-mono border border-[#DCE4F0] dark:border-slate-700 rounded-md bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100"
                  >
                    <option value="usb" disabled={!webUsbAvailable}>
                      WebUSB {!webUsbAvailable ? '(N/A)' : ''}
                    </option>
                    <option value="serial" disabled={!webSerialAvailable}>
                      Serial {!webSerialAvailable ? '(N/A)' : ''}
                    </option>
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={escPosBusy || (!webUsbAvailable && !webSerialAvailable)}
                    onClick={() => void handleDirectEscPosPrint(true)}
                    className="px-2.5 py-1 rounded-md border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#0D9488] text-[11px] font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap disabled:opacity-45 transition-colors"
                    title="Send raw ESC/POS bytes directly to connected thermal printer"
                  >
                    Direct Print
                  </button>
                  <button
                    type="button"
                    disabled={escPosBusy || (!webUsbAvailable && !webSerialAvailable)}
                    onClick={() => void handleOpenCashDrawer()}
                    className="px-2.5 py-1 rounded-md border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#0D9488] text-[11px] font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap disabled:opacity-45 transition-colors"
                    title="Trigger RJ11/RJ12 cash drawer kick via thermal printer"
                  >
                    Kick Drawer
                  </button>
                </div>
              </div>
              {escPosError && (
                <p className="text-[11px] text-[#DC2626] dark:text-red-400">{escPosError}</p>
              )}
            </div>
          )}

          {/* Expandable WhatsApp Panel */}
          {showWhatsAppPanel && (
            <div className="no-print shrink-0 px-4 py-3 border-b border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-2">
              <label className="block text-[11px] font-semibold text-emerald-950 dark:text-emerald-200">
                Customer WhatsApp Number (Default Country Code +{defaultCountryCode})
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="tel"
                  value={waPhoneInput}
                  onChange={(e) => {
                    setWaPhoneInput(e.target.value);
                    setWaFallbackUrl(null);
                  }}
                  placeholder="024 412 3456 or +233244123456"
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-emerald-300 dark:border-emerald-800 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-emerald-600"
                />
                <button
                  type="button"
                  disabled={waSending}
                  onClick={() => void handleDispatchWhatsApp()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <Send className="w-3 h-3" />
                  {waSending ? 'Sending...' : 'Send'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyMessage()}
                  title="Copy formatted receipt message"
                  aria-label="Copy formatted receipt message"
                  className="p-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-[#0B1320] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 transition-colors"
                >
                  {copiedMsg ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
              {waFallbackUrl && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-emerald-800 dark:text-emerald-300">
                    Ready to launch pre-filled WhatsApp receipt:
                  </span>
                  <a
                    href={waFallbackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[11px] font-semibold hover:bg-emerald-800 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Open WhatsApp Chat
                  </a>
                </div>
              )}
            </div>
          )}

          {/* Thermal Paper Preview Well */}
          <div className="pos-scroll flex-1 min-h-0 overflow-y-auto bg-[#F1F5F9] dark:bg-[#0B1320] p-4 sm:p-5">
            <div className="p-5 sm:p-6 font-mono text-xs bg-white text-slate-800 space-y-2 rounded-xl border border-[#DCE4F0] dark:border-slate-700 shadow-[0_6px_24px_-12px_rgba(15,23,42,0.18)]">
              <div className="text-center space-y-1 border-b border-dashed border-slate-300 pb-2">
                {rf.logo && sanitizeImageSrc(organization.logoUrl) && (
                  <img
                    src={sanitizeImageSrc(organization.logoUrl)!}
                    alt={organization.businessName}
                    referrerPolicy="no-referrer"
                    className="h-10 mx-auto object-contain mb-2"
                  />
                )}
                <p className="text-sm font-bold text-slate-900 uppercase">
                  {organization.businessName}
                </p>
                {rf.branchInfo && branch && (
                  <>
                    <p className="font-medium text-slate-700">{branch.branchName}</p>
                    {branch.address && <p className="text-slate-500">{branch.address}</p>}
                    {branch.contactNumber && (
                      <p className="text-slate-500">Tel: {branch.contactNumber}</p>
                    )}
                  </>
                )}
                {rf.receiptHeader && settings?.receiptHeader && (
                  <p className="text-[11px] text-slate-500 pt-1">{settings.receiptHeader}</p>
                )}
              </div>

              <div className="space-y-1 border-b border-dashed border-slate-300 pb-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">Receipt No:</span>
                  <span className="font-semibold text-slate-900">{sale.transactionNumber}</span>
                </div>
                {rf.date && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Date:</span>
                    <span>{formatDateTime(sale.createdAt)}</span>
                  </div>
                )}
                {rf.cashier && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Cashier:</span>
                    <span>{sale.cashierName || 'Staff'}</span>
                  </div>
                )}
                {rf.customer && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Customer:</span>
                    <span>
                      {sale.customerName || 'Walk-in Customer'}
                      {sale.priceTier === 'wholesale' ? ' (Wholesale)' : ''}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-2">
                <div className="flex justify-between gap-2 font-semibold text-slate-600">
                  <span>Item</span>
                  <span>Amount</span>
                </div>
                {items.map((item) => {
                  const unitLabel = item.unitCode ? item.unitCode.trim().toLowerCase() : '';
                  const hasBaseQty = Boolean(
                    rf.itemBreakdown &&
                      item.conversionFactor &&
                      item.conversionFactor > 1 &&
                      item.baseQuantity
                  );
                  const hasSku = Boolean(rf.itemSku && item.sku);
                  const hasDiscount = Boolean(rf.itemBreakdown && item.discountMinor > 0);
                  const hasExtraLine = hasBaseQty || hasSku || hasDiscount;
                  return (
                    <div key={item.itemId} className="space-y-0.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-slate-900">
                        <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
                          <span className="font-medium break-words max-w-full">
                            {item.productName}
                          </span>
                          {rf.itemBreakdown && (
                            <span className="text-[10px] leading-tight font-normal text-slate-500 tabular-nums whitespace-nowrap">
                              {item.quantity}
                              {unitLabel}
                              <span className="mx-0.5">×</span>
                              {formatMoney(item.unitPriceMinor, sym)}
                            </span>
                          )}
                        </span>
                        <span className="ml-auto tabular-nums font-semibold text-slate-900 whitespace-nowrap shrink-0">
                          {formatMoney(item.lineTotalMinor, sym)}
                        </span>
                      </div>
                      {hasExtraLine && (
                        <div className="text-[10px] text-slate-500 flex justify-between gap-2">
                          <span>
                            {hasBaseQty ? `${item.baseQuantity} base` : ''}
                            {hasSku ? `${hasBaseQty ? ' · ' : ''}SKU: ${item.sku}` : ''}
                          </span>
                          {hasDiscount && (
                            <span className="shrink-0">
                              Disc: -{formatMoney(item.discountMinor, sym)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="space-y-1 border-b border-dashed border-slate-300 pb-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">Subtotal</span>
                  <span className="tabular-nums">{formatMoney(sale.subtotalMinor, sym)}</span>
                </div>
                {rf.discount && sale.discountMinor > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="tabular-nums">-{formatMoney(sale.discountMinor, sym)}</span>
                  </div>
                )}
                {(sale.promoDiscountMinor || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Promo ({sale.promoCode || 'Code'})</span>
                    <span className="tabular-nums">
                      -{formatMoney(sale.promoDiscountMinor || 0, sym)}
                    </span>
                  </div>
                )}
                {(sale.loyaltyDiscountMinor || 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      Loyalty Redeemed ({sale.loyaltyPointsUsed || 0} pts)
                    </span>
                    <span className="tabular-nums">
                      -{formatMoney(sale.loyaltyDiscountMinor || 0, sym)}
                    </span>
                  </div>
                )}
                {rf.tax && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      Tax ({organization.taxLabel || 'VAT'}
                      {settings?.taxIncludedInPrice ? ' Incl.' : ''})
                    </span>
                    <span className="tabular-nums">
                      {formatTaxDisplayValue({
                        taxMinor: sale.taxMinor,
                        currencySymbol: sym,
                        defaultTaxRateBps: organization.defaultTaxRateBps,
                        taxDisplayMode: settings?.taxDisplayMode,
                      })}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-slate-900 pt-1">
                  <span>GRAND TOTAL</span>
                  <span className="tabular-nums">{formatMoney(sale.totalMinor, sym)}</span>
                </div>
              </div>

              {rf.paymentMethod && (
                <div className="space-y-1 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Payment Method</span>
                    <span className="uppercase font-medium text-right">
                      {formatSalePaymentSummary(effectiveSale || sale, fallbackPayments, {
                        uppercase: true,
                        includeSplitPrefix: true,
                      })}
                    </span>
                  </div>
                  {effectiveBreakdown.length > 1 ? (
                    <div className="pl-2 border-l border-slate-200 space-y-0.5 text-[10.5px] text-slate-600">
                      {effectiveBreakdown
                        .filter((entry) => entry.method !== 'credit')
                        .map((entry, idx) => (
                          <div key={`${entry.method}-${idx}`} className="flex justify-between gap-2">
                            <span className="truncate">
                              {formatPaymentMethodLabel(entry.method)}
                              {entry.reference ? ` (${entry.reference})` : ''}
                            </span>
                            <span className="tabular-nums shrink-0 font-medium text-slate-800">
                              {formatMoney(entry.amountMinor, sym)}
                            </span>
                          </div>
                        ))}
                    </div>
                  ) : (
                    <>
                      {(sale.storeCreditUsedMinor || 0) > 0 && (
                        <div className="flex justify-between">
                          <span className="text-slate-500">Store Credit Applied</span>
                          <span className="tabular-nums">
                            {formatMoney(sale.storeCreditUsedMinor || 0, sym)}
                          </span>
                        </div>
                      )}
                      {(sale.giftCardUsedMinor || 0) > 0 && (
                        <div className="flex justify-between">
                          <span className="text-slate-500">
                            Gift Card ({sale.giftCardCode || 'Applied'})
                          </span>
                          <span className="tabular-nums">
                            {formatMoney(sale.giftCardUsedMinor || 0, sym)}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                  {sale.amountTenderedMinor !== undefined && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">Amount Received</span>
                      <span className="tabular-nums">
                        {formatMoney(sale.amountTenderedMinor, sym)}
                      </span>
                    </div>
                  )}
                  {sale.changeMinor !== undefined && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">Change Given</span>
                      <span className="tabular-nums">{formatMoney(sale.changeMinor, sym)}</span>
                    </div>
                  )}
                  {(sale.creditBalanceMinor || 0) > 0 && (
                    <div className="flex justify-between font-bold text-rose-700">
                      <span>Balance Due (Credit)</span>
                      <span className="tabular-nums">
                        {formatMoney(sale.creditBalanceMinor || 0, sym)}
                      </span>
                    </div>
                  )}
                  {(sale.loyaltyPointsEarned || 0) > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Loyalty Points Earned</span>
                      <span className="tabular-nums font-semibold">
                        +{sale.loyaltyPointsEarned}
                      </span>
                    </div>
                  )}
                  {sale.overrideApprovedBy && (
                    <div className="flex justify-between text-amber-700">
                      <span>Supervisor Override</span>
                      <span>PIN Authorized</span>
                    </div>
                  )}
                </div>
              )}

              {((rf.returnPolicy && settings?.returnPolicy) ||
                (rf.receiptFooter && settings?.receiptFooter)) && (
                <div className="text-center text-[11px] text-slate-500 pt-2 border-t border-dashed border-slate-300 space-y-1">
                  {rf.returnPolicy && settings?.returnPolicy && <p>{settings.returnPolicy}</p>}
                  {rf.receiptFooter && settings?.receiptFooter && (
                    <p className="font-medium text-slate-700">{settings.receiptFooter}</p>
                  )}
                </div>
              )}

              {showPlatformAttribution && (
                <p className="text-center text-[9.5px] text-slate-400 pt-1 tracking-tight">
                  {PLATFORM_RECEIPT_ATTRIBUTION}
                </p>
              )}
            </div>
          </div>

          {/* Clean Footer */}
          <div className="no-print shrink-0 px-4 py-3 border-t border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-[#0E1729] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="w-full h-10 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] active:scale-[0.985] text-white text-xs font-bold shadow-[0_6px_16px_-6px_rgba(37,99,235,0.55)] transition-[transform,box-shadow,background-color]"
            >
              Done
            </button>
          </div>
        </div>
      </div>

      <PrintOptionsModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={{
          kind: 'receipt',
          title: `Receipt ${sale.transactionNumber}`,
          organizationName: organization.businessName,
          branchLabel: branch ? branch.branchName : undefined,
          receiptData: {
            organization,
            branch,
            settings,
            sale,
            items,
            showPlatformAttribution,
          },
        }}
      />
    </>
  );
}
