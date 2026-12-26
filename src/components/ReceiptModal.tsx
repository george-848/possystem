import { useEffect, useMemo, useState } from 'react';
import {
  Check,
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
import { useToast } from '../contexts/ToastContext';
import {
  isWebSerialSupported,
  isWebUsbSupported,
  openCashDrawerEscPos,
  printEscPosReceipt,
  type ThermalWidth,
} from '../lib/escposPrinter';
import { formatDateTime, formatMoney, formatTaxDisplayValue } from '../lib/money';
import { resolveReceiptFields } from '../lib/receiptConfig';
import { sanitizeImageSrc } from '../lib/url';
import {
  buildReceiptWhatsAppMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from '../lib/whatsapp';
import { apiRequest } from '../services/auditService';
import { downloadReceiptPdf } from '../services/posService';
import { reprintOrderTicket } from '../services/restaurantService';
import { buildTicketLinesFromTicket } from '../lib/restaurantRouting';
import { printLinesViaBrowser } from '../lib/escposPrinter';
import type { Branch, OrderTicket, Organization, Sale, SaleItem, SystemSettings } from '../types/pos';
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
  const { notify } = useToast();
  const [printOpen, setPrintOpen] = useState(false);
  const [showWhatsAppPanel, setShowWhatsAppPanel] = useState(false);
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
  const webUsbAvailable = isWebUsbSupported();
  const webSerialAvailable = isWebSerialSupported();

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
      setWaFallbackUrl(null);
      setCopiedMsg(false);
      setEscPosError(null);
    }
  }, [open, sale?.saleId, matchedCustomerPhone]);

  if (!open || !sale || !organization) return null;
  const sym = organization.currencySymbol || 'GH₵';
  const rf = resolveReceiptFields(settings);
  const defaultCountryCode = settings?.whatsappDefaultCountryCode || '233';

  const receiptMessage = buildReceiptWhatsAppMessage({
    businessName: organization.businessName,
    branchName: branch ? `${branch.branchName} (${branch.branchCode})` : undefined,
    currencySymbol: sym,
    sale,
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
        sale,
        items,
        width: thermalWidth,
        transport: thermalTransport,
        openDrawer,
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
      <div className="no-print fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#0B1320]/72 backdrop-blur-xs p-4">
        <div className="api-glass-card rounded-xl max-w-md w-full max-h-[92vh] my-auto flex flex-col shadow-xl overflow-hidden">
          <div className="no-print flex items-center justify-between px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800 api-glass-header-strip gap-2">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white truncate">
              Official Retail Receipt
            </h3>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowWhatsAppPanel((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors ${
                  showWhatsAppPanel
                    ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-[#16A34A] dark:text-emerald-300'
                    : 'api-pill-btn'
                }`}
                title="Send digital receipt via WhatsApp"
              >
                <MessageCircle className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" />
                WhatsApp
              </button>
              <button
                type="button"
                onClick={() => {
                  void downloadReceiptPdf({ organization, branch, settings, sale, items });
                }}
                className="api-pill-btn px-2.5 py-1.5 text-xs whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                PDF
              </button>
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold text-white transition-colors whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={onClose}
                className="api-pill-btn p-1.5"
                aria-label="Close receipt"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Station Tickets Reprint Strip (Restaurant Module Only) */}
          {saleTickets.length > 0 && (
            <div className="no-print px-4 py-2 border-b border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/30 flex flex-wrap items-center gap-1.5">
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

          {/* Direct Thermal ESC/POS Bar */}
          <div className="no-print px-4 py-2 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/50 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px]">
                <Usb className="w-3.5 h-3.5 text-[#0D9488]" />
                <span className="font-semibold text-[#172033] dark:text-slate-200">ESC/POS</span>
                <select
                  aria-label="Thermal paper width"
                  value={thermalWidth}
                  onChange={(e) => setThermalWidth(e.target.value as ThermalWidth)}
                  className="px-1.5 py-0.5 text-[11px] font-mono border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100"
                >
                  <option value="80mm">80mm</option>
                  <option value="58mm">58mm</option>
                </select>
                <select
                  aria-label="Thermal hardware transport"
                  value={thermalTransport}
                  onChange={(e) => setThermalTransport(e.target.value as 'usb' | 'serial')}
                  className="px-1.5 py-0.5 text-[11px] font-mono border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100"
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
                  className="api-pill-btn px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-45"
                  title="Send raw ESC/POS bytes directly to connected thermal printer"
                >
                  Direct ESC/POS
                </button>
                <button
                  type="button"
                  disabled={escPosBusy || (!webUsbAvailable && !webSerialAvailable)}
                  onClick={() => void handleOpenCashDrawer()}
                  className="api-pill-btn px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-45"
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

          {showWhatsAppPanel && (
            <div className="no-print px-4 py-3 border-b border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-2">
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
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-emerald-300 dark:border-emerald-800 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-emerald-600"
                />
                <button
                  type="button"
                  disabled={waSending}
                  onClick={() => void handleDispatchWhatsApp()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <Send className="w-3 h-3" />
                  {waSending ? 'Sending...' : 'Send'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyMessage()}
                  title="Copy formatted receipt message"
                  className="p-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-[#0B1320] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50"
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-700 text-white text-[11px] font-semibold hover:bg-emerald-800 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Open WhatsApp Chat
                  </a>
                </div>
              )}
            </div>
          )}

          <div className="p-6 overflow-y-auto font-mono text-xs bg-white text-slate-800 space-y-4">
            <div className="text-center space-y-1 border-b border-dashed border-slate-300 pb-4">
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
                  <p className="font-medium text-slate-700">
                    {branch.branchName} ({branch.branchCode})
                  </p>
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

            <div className="space-y-1 border-b border-dashed border-slate-300 pb-3">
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

            <div className="space-y-2 border-b border-dashed border-slate-300 pb-3">
              <div className="flex justify-between font-semibold text-slate-600">
                <span>Item</span>
                <span>Amount</span>
              </div>
              {items.map((item) => (
                <div key={item.itemId} className="space-y-0.5">
                  <div className="flex justify-between text-slate-900">
                    <span className="font-medium">{item.productName}</span>
                    <span className="tabular-nums font-semibold">
                      {formatMoney(item.lineTotalMinor, sym)}
                    </span>
                  </div>
                  {(rf.itemBreakdown || (rf.itemSku && item.sku)) && (
                    <div className="text-[11px] text-slate-500 flex justify-between gap-2">
                      <span>
                        {rf.itemBreakdown
                          ? `${item.quantity}${item.unitCode ? ` ${item.unitCode}` : ''} × ${formatMoney(item.unitPriceMinor, sym)}${
                              item.conversionFactor && item.conversionFactor > 1 && item.baseQuantity
                                ? ` (${item.baseQuantity} base)`
                                : ''
                            }`
                          : ''}
                        {rf.itemSku && item.sku
                          ? `${rf.itemBreakdown ? ' · ' : ''}SKU: ${item.sku}`
                          : ''}
                      </span>
                      {rf.itemBreakdown && item.discountMinor > 0 && (
                        <span>Disc: -{formatMoney(item.discountMinor, sym)}</span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-3">
              <div className="flex justify-between">
                <span className="text-slate-500">Subtotal</span>
                <span className="tabular-nums">{formatMoney(sale.subtotalMinor, sym)}</span>
              </div>
              {rf.discount && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Discount</span>
                  <span className="tabular-nums">-{formatMoney(sale.discountMinor, sym)}</span>
                </div>
              )}
              {(sale.promoDiscountMinor || 0) > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Promo ({sale.promoCode || 'Code'})</span>
                  <span className="tabular-nums">-{formatMoney(sale.promoDiscountMinor || 0, sym)}</span>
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
                <div className="flex justify-between">
                  <span className="text-slate-500">Payment Method</span>
                  <span className="uppercase font-medium">
                    {sale.paymentMethod.replace('_', ' ')}
                  </span>
                </div>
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
                    <span className="tabular-nums font-semibold">+{sale.loyaltyPointsEarned}</span>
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
              <div className="text-center text-[11px] text-slate-500 pt-3 border-t border-dashed border-slate-300 space-y-1.5">
                {rf.returnPolicy && settings?.returnPolicy && <p>{settings.returnPolicy}</p>}
                {rf.receiptFooter && settings?.receiptFooter && (
                  <p className="font-medium text-slate-700">{settings.receiptFooter}</p>
                )}
              </div>
            )}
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
          branchLabel: branch ? `${branch.branchName} (${branch.branchCode})` : undefined,
          receiptData: {
            organization,
            branch,
            settings,
            sale,
            items,
          },
        }}
      />
    </>
  );
}
