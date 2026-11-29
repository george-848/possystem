import React, { useMemo, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  FileText,
  MessageCircle,
  Plus,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney, toMinorUnits } from '../lib/money';
import { downloadStructuredPdf } from '../lib/printPdf';
import {
  buildQuoteWhatsAppMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from '../lib/whatsapp';
import { apiRequest } from '../services/auditService';
import {
  convertLeadToCustomer,
  createCrmLead,
  createCrmQuote,
  updateCrmLeadStage,
  updateCrmQuoteStatus,
} from '../services/enterpriseService';
import type {
  CrmLead,
  CrmLeadStage,
  CrmQuote,
  CrmQuoteItem,
  CrmQuoteStatus,
} from '../types/pos';

const STAGES: CrmLeadStage[] = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];
const QUOTE_STATUSES: CrmQuoteStatus[] = ['draft', 'sent', 'accepted', 'declined', 'expired'];

interface QuoteDraftLine {
  productId: string;
  description: string;
  quantity: string;
  unitPriceStr: string;
}

export default function CrmPage() {
  const { organization, systemSettings, activeBranchId, hasPermission } = useAuth();
  const { crmLeads, crmQuotes, products, branchInventory } = useData();
  const { notify } = useToast();

  const sym = organization?.currencySymbol || 'GH₵';
  const canManage = hasPermission('crm.manage');
  const [tab, setTab] = useState<'pipeline' | 'quotes'>('pipeline');

  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [leadName, setLeadName] = useState('');
  const [leadCompany, setLeadCompany] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadSource, setLeadSource] = useState<CrmLead['source']>('whatsapp');
  const [leadValueStr, setLeadValueStr] = useState('0');
  const [leadAssignee, setLeadAssignee] = useState('');
  const [leadNotes, setLeadNotes] = useState('');
  const [savingLead, setSavingLead] = useState(false);

  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [quoteLeadId, setQuoteLeadId] = useState('');
  const [quoteCustomerName, setQuoteCustomerName] = useState('');
  const [quoteCustomerPhone, setQuoteCustomerPhone] = useState('');
  const [quoteCustomerEmail, setQuoteCustomerEmail] = useState('');
  const [quoteValidUntil, setQuoteValidUntil] = useState(() => {
    const d = new Date(Date.now() + 14 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [quoteDiscountStr, setQuoteDiscountStr] = useState('0');
  const [quoteTaxStr, setQuoteTaxStr] = useState('0');
  const [quoteNotes, setQuoteNotes] = useState('');
  const [quoteLines, setQuoteLines] = useState<QuoteDraftLine[]>([
    { productId: '', description: '', quantity: '1', unitPriceStr: '0' },
  ]);
  const [savingQuote, setSavingQuote] = useState(false);

  const [dispatchingQuoteId, setDispatchingQuoteId] = useState<string | null>(null);

  const priceLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of branchInventory) {
      if (inv.branchId === activeBranchId) {
        map.set(inv.productId, inv.sellingPriceMinor);
      }
    }
    return map;
  }, [branchInventory, activeBranchId]);

  const metrics = useMemo(() => {
    const openLeads = crmLeads.filter((l) => l.stage !== 'won' && l.stage !== 'lost');
    const wonLeads = crmLeads.filter((l) => l.stage === 'won');
    return {
      openCount: openLeads.length,
      pipelineValueMinor: openLeads.reduce((s, l) => s + l.estimatedValueMinor, 0),
      wonValueMinor: wonLeads.reduce((s, l) => s + l.estimatedValueMinor, 0),
      quotesValueMinor: crmQuotes
        .filter((q) => q.status !== 'declined' && q.status !== 'expired')
        .reduce((s, q) => s + q.totalMinor, 0),
    };
  }, [crmLeads, crmQuotes]);

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId) return;
    setSavingLead(true);
    try {
      await createCrmLead({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        fullName: leadName,
        companyName: leadCompany || undefined,
        phone: leadPhone || undefined,
        email: leadEmail || undefined,
        source: leadSource,
        estimatedValueMinor: toMinorUnits(leadValueStr || '0'),
        assignedToName: leadAssignee || undefined,
        notes: leadNotes || undefined,
      });
      notify('success', 'Lead Added', `${leadName} added to sales pipeline.`);
      setLeadModalOpen(false);
      setLeadName('');
      setLeadCompany('');
      setLeadPhone('');
      setLeadEmail('');
      setLeadValueStr('0');
      setLeadAssignee('');
      setLeadNotes('');
    } catch (err) {
      notify('error', 'Failed', err instanceof Error ? err.message : 'Could not create lead.');
    } finally {
      setSavingLead(false);
    }
  };

  const handleStageChange = async (lead: CrmLead, stage: CrmLeadStage) => {
    try {
      await updateCrmLeadStage(lead.leadId, stage, lead.convertedCustomerId);
      notify('success', 'Pipeline Updated', `${lead.fullName} moved to ${stage}.`);
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update stage.');
    }
  };

  const handleConvertLead = async (lead: CrmLead) => {
    try {
      await convertLeadToCustomer(lead);
      notify('success', 'Lead Converted', `${lead.fullName} is now in Customers.`);
    } catch (err) {
      notify('error', 'Conversion Failed', err instanceof Error ? err.message : 'Unable to convert lead.');
    }
  };

  const applyLeadToQuote = (leadId: string) => {
    setQuoteLeadId(leadId);
    const found = crmLeads.find((l) => l.leadId === leadId);
    if (found) {
      setQuoteCustomerName(found.fullName);
      setQuoteCustomerPhone(found.phone || '');
      setQuoteCustomerEmail(found.email || '');
    }
  };

  const updateQuoteLine = (idx: number, patch: Partial<QuoteDraftLine>) => {
    setQuoteLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (patch.productId !== undefined && patch.productId) {
          const prod = products.find((p) => p.productId === patch.productId);
          if (prod) {
            next.description = prod.name;
            const unitPrice = priceLookup.get(prod.productId) ?? prod.sellingPriceMinor;
            next.unitPriceStr = (unitPrice / 100).toFixed(2);
          }
        }
        return next;
      })
    );
  };

  const handleCreateQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId) return;
    const parsedItems: CrmQuoteItem[] = quoteLines
      .map((line) => {
        const qty = Math.max(1, Math.round(Number(line.quantity) || 1));
        const unitPriceMinor = toMinorUnits(line.unitPriceStr || '0');
        return {
          ...(line.productId ? { productId: line.productId } : {}),
          description: line.description.trim(),
          quantity: qty,
          unitPriceMinor,
          lineTotalMinor: qty * unitPriceMinor,
        };
      })
      .filter((i) => i.description.length > 0);

    if (parsedItems.length === 0) {
      notify('error', 'Line Items Required', 'Add at least one item description to the quotation.');
      return;
    }

    setSavingQuote(true);
    try {
      await createCrmQuote({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        leadId: quoteLeadId || undefined,
        customerName: quoteCustomerName,
        customerPhone: quoteCustomerPhone || undefined,
        customerEmail: quoteCustomerEmail || undefined,
        validUntil: quoteValidUntil,
        items: parsedItems,
        discountMinor: toMinorUnits(quoteDiscountStr || '0'),
        taxMinor: toMinorUnits(quoteTaxStr || '0'),
        notes: quoteNotes || undefined,
      });
      notify('success', 'Quotation Created', `Draft quote prepared for ${quoteCustomerName}.`);
      setQuoteModalOpen(false);
      setQuoteLeadId('');
      setQuoteCustomerName('');
      setQuoteCustomerPhone('');
      setQuoteCustomerEmail('');
      setQuoteDiscountStr('0');
      setQuoteTaxStr('0');
      setQuoteNotes('');
      setQuoteLines([{ productId: '', description: '', quantity: '1', unitPriceStr: '0' }]);
    } catch (err) {
      notify('error', 'Failed', err instanceof Error ? err.message : 'Unable to save quotation.');
    } finally {
      setSavingQuote(false);
    }
  };

  const handleDownloadQuotePdf = (quote: CrmQuote) => {
    downloadStructuredPdf({
      title: `Quotation ${quote.quoteNumber}`,
      organizationName: organization?.businessName || 'SellarPro Store',
      subtitle: `Prepared for ${quote.customerName} | Valid until ${quote.validUntil} | Status: ${quote.status.toUpperCase()}`,
      filename: `${quote.quoteNumber}.pdf`,
      summaryItems: [
        { label: 'Subtotal', value: formatMoney(quote.subtotalMinor, sym) },
        { label: 'Discount', value: formatMoney(quote.discountMinor, sym) },
        { label: 'Tax', value: formatMoney(quote.taxMinor, sym) },
        { label: 'Estimated Total', value: formatMoney(quote.totalMinor, sym) },
      ],
      headers: ['Item Description', 'Qty', 'Unit Price', 'Line Total'],
      rows: quote.items.map((item) => [
        item.description,
        item.quantity,
        formatMoney(item.unitPriceMinor, sym),
        formatMoney(item.lineTotalMinor, sym),
      ]),
      footerNote: quote.notes,
    });
  };

  const handleWhatsAppRelay = async (quote: CrmQuote) => {
    if (!organization) return;
    const digits = sanitizeWhatsAppPhone(
      quote.customerPhone,
      systemSettings?.whatsappDefaultCountryCode || '233'
    );
    if (!digits) {
      notify('info', 'Phone Missing', 'Add a valid customer phone number or use the direct WhatsApp link.');
      return;
    }
    const message = buildQuoteWhatsAppMessage({
      businessName: organization.businessName,
      currencySymbol: sym,
      quote,
    });
    setDispatchingQuoteId(quote.quoteId);
    try {
      const res = await apiRequest<{ dispatched: boolean; mode: string }>(
        '/api/integrations/whatsapp-notify',
        {
          method: 'POST',
          body: JSON.stringify({
            organizationId: organization.organizationId,
            recipientPhone: digits,
            message,
          }),
        }
      );
      await updateCrmQuoteStatus(quote.quoteId, 'sent');
      if (res.dispatched) {
        notify('success', 'Quote Sent via WhatsApp API', `Delivered ${quote.quoteNumber} to customer.`);
      } else {
        notify('info', 'Quote Marked Sent', 'Use the Open in WhatsApp link next to send manually via WhatsApp.');
      }
    } catch {
      notify('info', 'Direct WhatsApp Ready', 'Use the WhatsApp shortcut link on this row to share the quote.');
    } finally {
      setDispatchingQuoteId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Briefcase className="w-5 h-5 text-sky-600" />
            CRM & Sales Pipeline
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Track prospective deals, convert won leads into customers, and issue PDF/WhatsApp quotes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setLeadModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white"
              >
                <Plus className="w-3.5 h-3.5" /> Add Lead
              </button>
              <button
                type="button"
                onClick={() => setQuoteModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                <FileText className="w-3.5 h-3.5" /> New Quotation
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Active Leads</p>
          <p className="text-2xl font-bold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {metrics.openCount}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Open Pipeline Value</p>
          <p className="text-2xl font-bold font-mono tabular-nums mt-1 text-sky-600 dark:text-sky-400">
            {formatMoney(metrics.pipelineValueMinor, sym)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Won Deals Value</p>
          <p className="text-2xl font-bold font-mono tabular-nums mt-1 text-emerald-600 dark:text-emerald-400">
            {formatMoney(metrics.wonValueMinor, sym)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Active Quotes Total</p>
          <p className="text-2xl font-bold font-mono tabular-nums mt-1 text-indigo-600 dark:text-indigo-400">
            {formatMoney(metrics.quotesValueMinor, sym)}
          </p>
        </div>
      </div>

      <div className="flex gap-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-1 w-fit">
        <button
          type="button"
          onClick={() => setTab('pipeline')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
            tab === 'pipeline'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Sales Pipeline ({crmLeads.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('quotes')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
            tab === 'quotes'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Quotations & Estimates ({crmQuotes.length})
        </button>
      </div>

      {tab === 'pipeline' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3 font-semibold">Lead / Company</th>
                  <th className="px-4 py-3 font-semibold">Contact</th>
                  <th className="px-4 py-3 font-semibold">Source</th>
                  <th className="px-4 py-3 font-semibold">Stage</th>
                  <th className="px-4 py-3 font-semibold text-right">Est. Value</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {crmLeads.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      No CRM leads recorded yet.
                    </td>
                  </tr>
                ) : (
                  crmLeads.map((lead) => (
                    <tr key={lead.leadId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {lead.fullName}
                        </p>
                        {lead.companyName && (
                          <p className="text-[11px] text-slate-500">{lead.companyName}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        <div>{lead.phone || '—'}</div>
                        <div className="text-[11px] text-slate-400">{lead.email || ''}</div>
                      </td>
                      <td className="px-4 py-3 capitalize">{lead.source.replace('_', ' ')}</td>
                      <td className="px-4 py-3">
                        <select
                          disabled={!canManage}
                          value={lead.stage}
                          onChange={(e) =>
                            void handleStageChange(lead, e.target.value as CrmLeadStage)
                          }
                          className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 capitalize"
                        >
                          {STAGES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                        {formatMoney(lead.estimatedValueMinor, sym)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {lead.convertedCustomerId ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-1 rounded">
                            <CheckCircle2 className="w-3 h-3" /> Customer
                          </span>
                        ) : canManage ? (
                          <button
                            type="button"
                            onClick={() => void handleConvertLead(lead)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px]"
                          >
                            <UserPlus className="w-3 h-3" /> Convert
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'quotes' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3 font-semibold">Quote #</th>
                  <th className="px-4 py-3 font-semibold">Customer</th>
                  <th className="px-4 py-3 font-semibold">Valid Until</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Total</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {crmQuotes.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      No quotations created yet.
                    </td>
                  </tr>
                ) : (
                  crmQuotes.map((quote) => {
                    const digits = sanitizeWhatsAppPhone(
                      quote.customerPhone,
                      systemSettings?.whatsappDefaultCountryCode || '233'
                    );
                    const waUrl = buildWhatsAppUrl(
                      digits,
                      buildQuoteWhatsAppMessage({
                        businessName: organization?.businessName || 'SellarPro Store',
                        currencySymbol: sym,
                        quote,
                      })
                    );
                    return (
                      <tr
                        key={quote.quoteId}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-3">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {quote.quoteNumber}
                          </span>
                          <p className="text-[11px] text-slate-400">
                            {formatDateTime(quote.createdAt)}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{quote.customerName}</div>
                          <div className="text-[11px] text-slate-400">
                            {quote.items.length} line(s)
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {quote.validUntil}
                        </td>
                        <td className="px-4 py-3">
                          <select
                            disabled={!canManage}
                            value={quote.status}
                            onChange={(e) =>
                              void updateCrmQuoteStatus(
                                quote.quoteId,
                                e.target.value as CrmQuoteStatus
                              )
                            }
                            className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 capitalize"
                          >
                            {QUOTE_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                          {formatMoney(quote.totalMinor, sym)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDownloadQuotePdf(quote)}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                            >
                              PDF
                            </button>
                            {canManage && (
                              <button
                                type="button"
                                disabled={dispatchingQuoteId === quote.quoteId}
                                onClick={() => void handleWhatsAppRelay(quote)}
                                className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                              >
                                Send
                              </button>
                            )}
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold"
                            >
                              <MessageCircle className="w-3 h-3" /> WhatsApp
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {leadModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm">Add Pipeline Lead</h2>
              <button
                type="button"
                onClick={() => setLeadModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateLead} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Contact Name *</label>
                  <input
                    required
                    value={leadName}
                    onChange={(e) => setLeadName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Company</label>
                  <input
                    value={leadCompany}
                    onChange={(e) => setLeadCompany(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Phone</label>
                  <input
                    value={leadPhone}
                    onChange={(e) => setLeadPhone(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Email</label>
                  <input
                    type="email"
                    value={leadEmail}
                    onChange={(e) => setLeadEmail(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Source</label>
                  <select
                    value={leadSource}
                    onChange={(e) => setLeadSource(e.target.value as CrmLead['source'])}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  >
                    <option value="whatsapp">WhatsApp</option>
                    <option value="walk_in">Walk-in</option>
                    <option value="storefront">Online Storefront</option>
                    <option value="referral">Referral</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Estimated Value ({sym})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={leadValueStr}
                    onChange={(e) => setLeadValueStr(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Assigned Rep</label>
                <input
                  value={leadAssignee}
                  onChange={(e) => setLeadAssignee(e.target.value)}
                  placeholder="Optional rep name"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={leadNotes}
                  onChange={(e) => setLeadNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLeadModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingLead}
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold disabled:opacity-50"
                >
                  {savingLead ? 'Saving...' : 'Save Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {quoteModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-2xl p-5 space-y-4 my-6">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm">Create Quotation</h2>
              <button
                type="button"
                onClick={() => setQuoteModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateQuote} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Link CRM Lead (optional)</label>
                  <select
                    value={quoteLeadId}
                    onChange={(e) => applyLeadToQuote(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  >
                    <option value="">Manual customer entry</option>
                    {crmLeads.map((l) => (
                      <option key={l.leadId} value={l.leadId}>
                        {l.fullName} {l.companyName ? `(${l.companyName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Valid Until *</label>
                  <input
                    type="date"
                    required
                    value={quoteValidUntil}
                    onChange={(e) => setQuoteValidUntil(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Customer Name *</label>
                  <input
                    required
                    value={quoteCustomerName}
                    onChange={(e) => setQuoteCustomerName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Customer Phone (WhatsApp)</label>
                  <input
                    value={quoteCustomerPhone}
                    onChange={(e) => setQuoteCustomerPhone(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-semibold">Quotation Lines</label>
                  <button
                    type="button"
                    onClick={() =>
                      setQuoteLines((prev) => [
                        ...prev,
                        { productId: '', description: '', quantity: '1', unitPriceStr: '0' },
                      ])
                    }
                    className="text-indigo-600 font-semibold hover:underline"
                  >
                    + Add Line
                  </button>
                </div>

                {quoteLines.map((line, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center bg-slate-50 dark:bg-slate-800/50 p-2 rounded-lg"
                  >
                    <select
                      value={line.productId}
                      onChange={(e) => updateQuoteLine(idx, { productId: e.target.value })}
                      className="col-span-12 sm:col-span-4 px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-800"
                    >
                      <option value="">Custom item...</option>
                      {products.map((p) => (
                        <option key={p.productId} value={p.productId}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      required
                      placeholder="Description"
                      value={line.description}
                      onChange={(e) => updateQuoteLine(idx, { description: e.target.value })}
                      className="col-span-6 sm:col-span-4 px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-800"
                    />
                    <input
                      type="number"
                      min="1"
                      value={line.quantity}
                      onChange={(e) => updateQuoteLine(idx, { quantity: e.target.value })}
                      className="col-span-2 px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-800 font-mono"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={line.unitPriceStr}
                      onChange={(e) => updateQuoteLine(idx, { unitPriceStr: e.target.value })}
                      className="col-span-3 sm:col-span-1 px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-800 font-mono"
                    />
                    {quoteLines.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setQuoteLines((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="col-span-1 text-rose-500 hover:text-rose-700 flex justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Discount ({sym})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={quoteDiscountStr}
                    onChange={(e) => setQuoteDiscountStr(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Tax ({sym})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={quoteTaxStr}
                    onChange={(e) => setQuoteTaxStr(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium mb-1">Terms / Notes</label>
                <input
                  value={quoteNotes}
                  onChange={(e) => setQuoteNotes(e.target.value)}
                  placeholder="Delivery timeline or payment terms"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setQuoteModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingQuote}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold disabled:opacity-50"
                >
                  {savingQuote ? 'Creating...' : 'Create Quotation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
