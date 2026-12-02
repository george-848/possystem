import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  MessageCircle,
  Printer,
  Send,
  X,
} from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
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
import type { Branch, Organization, Sale, SaleItem, SystemSettings } from '../types/pos';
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
  const { customers } = useData();
  const { notify } = useToast();
  const [printOpen, setPrintOpen] = useState(false);
  const [showWhatsAppPanel, setShowWhatsAppPanel] = useState(false);
  const [waPhoneInput, setWaPhoneInput] = useState('');
  const [waSending, setWaSending] = useState(false);
  const [waFallbackUrl, setWaFallbackUrl] = useState<string | null>(null);
  const [copiedMsg, setCopiedMsg] = useState(false);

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
        status: 'sent' | 'wa_me_fallback';
        waMeUrl?: string;
        detail?: string;
      }>('/api/integrations/whatsapp-notify', {
        method: 'POST',
        body: JSON.stringify({
          phone: cleanPhone,
          message: receiptMessage,
          defaultCountryCode,
        }),
      });
      if (res.status === 'sent') {
        notify('success', 'WhatsApp Receipt Sent', `Delivered via Cloud API to +${cleanPhone}.`);
        setWaFallbackUrl(null);
      } else {
        setWaFallbackUrl(res.waMeUrl || directWaUrl);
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

  return (
    <>
      <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-md w-full max-h-[92vh] flex flex-col shadow-xl overflow-hidden">
          <div className="no-print flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Official Retail Receipt
            </h3>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowWhatsAppPanel((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                  showWhatsAppPanel
                    ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
                title="Send digital receipt via WhatsApp"
              >
                <MessageCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                WhatsApp
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadReceiptPdf({ organization, branch, settings, sale, items })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                PDF
              </button>
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 rounded-lg"
                aria-label="Close receipt"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {showWhatsAppPanel && (
            <div className="no-print px-4 py-3 border-b border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 space-y-2">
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
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-emerald-200 dark:border-emerald-800 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600"
                />
                <button
                  type="button"
                  disabled={waSending}
                  onClick={() => void handleDispatchWhatsApp()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                >
                  <Send className="w-3 h-3" />
                  {waSending ? 'Sending...' : 'Send'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyMessage()}
                  title="Copy formatted receipt message"
                  className="p-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50"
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 text-white text-[11px] font-semibold hover:bg-emerald-800 whitespace-nowrap"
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
                          ? `${item.quantity} × ${formatMoney(item.unitPriceMinor, sym)}`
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
