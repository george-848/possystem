import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Download, ExternalLink, Printer, X } from 'lucide-react';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney, formatTaxDisplayValue } from '../lib/money';
import {
  formatPaymentMethodLabel,
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
} from '../lib/paymentBreakdown';
import { downloadStructuredPdf } from '../lib/printPdf';
import { PLATFORM_RECEIPT_ATTRIBUTION, resolveReceiptFields } from '../lib/receiptConfig';
import { sanitizeImageSrc } from '../lib/url';
import type { Branch, Organization, Sale, SaleItem, SystemSettings } from '../types/pos';
import {
  BarcodeLabelsSheet,
  type BarcodeLabelConfig,
  type BarcodeLabelItem,
} from './BarcodeLabelSheet';

export type PrintPaperPreset =
  | 'thermal_80'
  | 'thermal_58'
  | 'a4_portrait'
  | 'a4_landscape'
  | 'letter_portrait'
  | 'letter_landscape';

export interface ProductionOrderPrintData {
  orderNumber: string;
  createdAtLabel: string;
  updatedAtLabel?: string;
  outputProductName: string;
  outputSku?: string;
  unitCode: string;
  bomVersion?: number;
  workflowTypeLabel: string;
  batchYieldQuantity: number;
  batchesMultiplier: number;
  status: string;
  stageLabel: string;
  stepIndex: number;
  totalSteps: number;
  progressPercent: number;
  stages: Array<{
    key: string;
    label: string;
    shortLabel: string;
    stepNumber: number;
    state: 'done' | 'current' | 'upcoming' | 'cancelled';
  }>;
  plannedQuantity: number;
  producedQuantity: number;
  wastageQuantity: number;
  materialCostFormatted: string;
  overheadCostFormatted: string;
  totalCostFormatted: string;
  batchNumber?: string;
  expiryDate?: string;
  notes?: string;
}

export interface PrintDocumentPayload {
  kind: 'receipt' | 'report' | 'purchase_order' | 'production_order' | 'barcode_labels';
  title: string;
  subtitle?: string;
  organizationName: string;
  branchLabel?: string;
  summaryItems?: Array<{ label: string; value: string }>;
  receiptData?: {
    organization: Organization;
    branch: Branch | null;
    settings: SystemSettings | null;
    sale: Sale;
    items: SaleItem[];
    showPlatformAttribution?: boolean;
  };
  productionOrderData?: ProductionOrderPrintData;
  tableData?: {
    filename: string;
    headers: string[];
    rows: Array<Array<string | number>>;
    footerNote?: string;
  };
  barcodeData?: {
    organization: Organization | null;
    items: BarcodeLabelItem[];
    config: BarcodeLabelConfig;
  };
}

interface PrintOptionsModalProps {
  open: boolean;
  onClose: () => void;
  document: PrintDocumentPayload | null;
}

const PAPER_OPTIONS_BY_KIND: Record<
  PrintDocumentPayload['kind'],
  Array<{ value: PrintPaperPreset; label: string; pageCss: string }>
> = {
  receipt: [
    { value: 'thermal_80', label: 'Thermal 80mm Roll', pageCss: '80mm auto' },
    { value: 'thermal_58', label: 'Thermal 58mm Roll', pageCss: '58mm auto' },
    { value: 'a4_portrait', label: 'A4 Sheet (Portrait)', pageCss: 'A4 portrait' },
  ],
  report: [
    { value: 'a4_portrait', label: 'A4 Portrait', pageCss: 'A4 portrait' },
    { value: 'a4_landscape', label: 'A4 Landscape', pageCss: 'A4 landscape' },
    { value: 'letter_portrait', label: 'Letter Portrait', pageCss: 'letter portrait' },
    { value: 'letter_landscape', label: 'Letter Landscape', pageCss: 'letter landscape' },
  ],
  purchase_order: [
    { value: 'a4_portrait', label: 'A4 Portrait', pageCss: 'A4 portrait' },
    { value: 'a4_landscape', label: 'A4 Landscape', pageCss: 'A4 landscape' },
    { value: 'letter_portrait', label: 'Letter Portrait', pageCss: 'letter portrait' },
    { value: 'letter_landscape', label: 'Letter Landscape', pageCss: 'letter landscape' },
  ],
  production_order: [
    { value: 'a4_portrait', label: 'A4 Portrait', pageCss: 'A4 portrait' },
    { value: 'a4_landscape', label: 'A4 Landscape', pageCss: 'A4 landscape' },
    { value: 'letter_portrait', label: 'Letter Portrait', pageCss: 'letter portrait' },
    { value: 'letter_landscape', label: 'Letter Landscape', pageCss: 'letter landscape' },
  ],
  barcode_labels: [
    { value: 'a4_portrait', label: 'A4 Label Sheet (Portrait)', pageCss: 'A4 portrait' },
    { value: 'thermal_58', label: 'Thermal Sticker Roll (58mm)', pageCss: '58mm auto' },
    { value: 'letter_portrait', label: 'Letter Label Sheet (Portrait)', pageCss: 'letter portrait' },
  ],
};

function ReceiptSheet({
  data,
  paperPreset,
  monochrome,
}: {
  data: NonNullable<PrintDocumentPayload['receiptData']>;
  paperPreset: PrintPaperPreset;
  monochrome: boolean;
}) {
  const { organization, branch, settings, sale, items } = data;
  const sym = organization.currencySymbol || 'GH₵';
  const rf = resolveReceiptFields(settings);
  const widthClass =
    paperPreset === 'thermal_58'
      ? 'max-w-[58mm] text-[10px]'
      : paperPreset === 'thermal_80'
        ? 'max-w-[80mm] text-[11px]'
        : 'max-w-[680px] text-xs';

  return (
    <div
      className={`mx-auto bg-white font-mono p-4 ${widthClass} ${
        monochrome ? 'text-black grayscale' : 'text-slate-800'
      }`}
    >
      <div className="text-center space-y-1 border-b border-dashed border-slate-400 pb-1.5">
        {rf.logo && sanitizeImageSrc(organization.logoUrl) && (
          <img
            src={sanitizeImageSrc(organization.logoUrl)!}
            alt={organization.businessName}
            referrerPolicy="no-referrer"
            className="h-9 mx-auto object-contain mb-1.5"
          />
        )}
        <p className="text-sm font-bold text-slate-950 uppercase">{organization.businessName}</p>
        {rf.branchInfo && branch && (
          <>
            <p className="font-semibold">
              {branch.branchName}
            </p>
            {branch.address && <p className="text-slate-600">{branch.address}</p>}
            {branch.contactNumber && <p className="text-slate-600">Tel: {branch.contactNumber}</p>}
          </>
        )}
        {rf.receiptHeader && settings?.receiptHeader && (
          <p className="pt-1 text-slate-600">{settings.receiptHeader}</p>
        )}
      </div>

      <div className="space-y-1 border-b border-dashed border-slate-400 py-1.5">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Receipt No:</span>
          <span className="font-bold text-slate-950">{sale.transactionNumber}</span>
        </div>
        {rf.date && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Date:</span>
            <span>{formatDateTime(sale.createdAt)}</span>
          </div>
        )}
        {rf.cashier && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Cashier:</span>
            <span>{sale.cashierName || 'Staff'}</span>
          </div>
        )}
        {rf.customer && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Customer:</span>
            <span>{sale.customerName || 'Walk-in Customer'}</span>
          </div>
        )}
      </div>

      <div className="space-y-1.5 border-b border-dashed border-slate-400 py-1.5">
        <div className="flex justify-between gap-2 font-bold text-slate-700">
          <span>Item</span>
          <span>Amount</span>
        </div>
        {items.map((item) => {
          const unitLabel = item.unitCode ? item.unitCode.trim().toLowerCase() : '';
          const hasSku = Boolean(rf.itemSku && item.sku);
          const hasDiscount = Boolean(rf.itemBreakdown && item.discountMinor > 0);
          const hasExtraLine = hasSku || hasDiscount;
          return (
            <div key={item.itemId} className="space-y-0.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-slate-950">
                <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
                  <span className="font-medium break-words max-w-full">{item.productName}</span>
                  {rf.itemBreakdown && (
                    <span className="text-[0.82em] leading-tight font-normal text-slate-600 tabular-nums whitespace-nowrap">
                      {item.quantity}
                      {unitLabel}
                      <span className="mx-0.5">×</span>
                      {formatMoney(item.unitPriceMinor, sym)}
                    </span>
                  )}
                </span>
                <span className="ml-auto tabular-nums font-semibold text-slate-950 whitespace-nowrap shrink-0">
                  {formatMoney(item.lineTotalMinor, sym)}
                </span>
              </div>
              {hasExtraLine && (
                <div className="text-[10px] text-slate-600 flex justify-between gap-2">
                  <span>{hasSku ? `SKU: ${item.sku}` : ''}</span>
                  {hasDiscount && (
                    <span className="shrink-0">Disc: -{formatMoney(item.discountMinor, sym)}</span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="space-y-1 border-b border-dashed border-slate-400 py-1.5">
        <div className="flex justify-between">
          <span className="text-slate-600">Subtotal</span>
          <span className="tabular-nums">{formatMoney(sale.subtotalMinor, sym)}</span>
        </div>
        {rf.discount && sale.discountMinor > 0 && (
          <div className="flex justify-between">
            <span className="text-slate-600">Discount</span>
            <span className="tabular-nums">-{formatMoney(sale.discountMinor, sym)}</span>
          </div>
        )}
        {rf.tax && (
          <div className="flex justify-between">
            <span className="text-slate-600">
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
        <div className="flex justify-between text-sm font-bold text-slate-950 pt-1">
          <span>GRAND TOTAL</span>
          <span className="tabular-nums">{formatMoney(sale.totalMinor, sym)}</span>
        </div>
      </div>

      {rf.paymentMethod && (
        <div className="space-y-1 py-1.5 text-[10px]">
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Payment Method</span>
            <span className="uppercase font-semibold text-right">
              {formatSalePaymentSummary(sale, undefined, {
                uppercase: true,
                includeSplitPrefix: true,
              })}
            </span>
          </div>
          {getSalePaymentBreakdown(sale).length > 1 && (
            <div className="pl-2 border-l border-slate-200 space-y-0.5 text-[9.5px] text-slate-600">
              {getSalePaymentBreakdown(sale)
                .filter((entry) => entry.method !== 'credit')
                .map((entry, idx) => (
                  <div key={`${entry.method}-${idx}`} className="flex justify-between gap-2">
                    <span className="truncate">
                      {formatPaymentMethodLabel(entry.method)}
                      {entry.reference ? ` (${entry.reference})` : ''}
                    </span>
                    <span className="tabular-nums shrink-0 font-medium text-slate-900">
                      {formatMoney(entry.amountMinor, sym)}
                    </span>
                  </div>
                ))}
            </div>
          )}
          {sale.amountTenderedMinor !== undefined && (
            <div className="flex justify-between">
              <span className="text-slate-600">Amount Received</span>
              <span className="tabular-nums">{formatMoney(sale.amountTenderedMinor, sym)}</span>
            </div>
          )}
          {sale.changeMinor !== undefined && (
            <div className="flex justify-between">
              <span className="text-slate-600">Change Given</span>
              <span className="tabular-nums">{formatMoney(sale.changeMinor, sym)}</span>
            </div>
          )}
        </div>
      )}

      {((rf.returnPolicy && settings?.returnPolicy) ||
        (rf.receiptFooter && settings?.receiptFooter)) && (
        <div className="text-center text-[10px] text-slate-600 pt-1.5 border-t border-dashed border-slate-400 space-y-1">
          {rf.returnPolicy && settings?.returnPolicy && <p>{settings.returnPolicy}</p>}
          {rf.receiptFooter && settings?.receiptFooter && (
            <p className="font-semibold text-slate-800">{settings.receiptFooter}</p>
          )}
        </div>
      )}

      {data.showPlatformAttribution && (
        <p className="text-center text-[8.5px] text-slate-400 pt-1 tracking-tight">
          {PLATFORM_RECEIPT_ATTRIBUTION}
        </p>
      )}
    </div>
  );
}

function TabularDocumentSheet({
  doc,
  monochrome,
}: {
  doc: PrintDocumentPayload;
  monochrome: boolean;
}) {
  const headers = doc.tableData?.headers || [];
  const rows = doc.tableData?.rows || [];

  return (
    <div
      className={`mx-auto bg-white p-6 text-xs ${
        monochrome ? 'text-black grayscale' : 'text-slate-900'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-300 pb-3 mb-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
            {doc.organizationName}
          </p>
          <h3 className="text-base font-bold text-slate-950 mt-0.5">{doc.title}</h3>
          {doc.subtitle && <p className="text-[11px] text-slate-600 mt-0.5">{doc.subtitle}</p>}
        </div>
        <div className="text-right text-[11px] text-slate-500 font-mono">
          {doc.branchLabel && <p>{doc.branchLabel}</p>}
          <p>Printed {new Date().toLocaleString()}</p>
        </div>
      </div>

      {doc.summaryItems && doc.summaryItems.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
          {doc.summaryItems.map((item) => (
            <div
              key={item.label}
              className="border border-slate-200 bg-slate-50/70 rounded-lg px-3 py-2"
            >
              <p className="text-[10px] text-slate-500 truncate">{item.label}</p>
              <p className="text-xs font-bold tabular-nums text-slate-950 mt-0.5">
                {item.value}
              </p>
            </div>
          ))}
        </div>
      )}

      <table className="w-full text-left border-collapse border border-slate-200">
        <thead>
          <tr className="bg-slate-900 text-white text-[11px]">
            {headers.map((h) => (
              <th key={h} className="py-2 px-2.5 font-semibold border-r border-slate-700 last:border-r-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 text-[11px]">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={Math.max(1, headers.length)} className="py-6 text-center text-slate-500">
                No records available for this document.
              </td>
            </tr>
          ) : (
            rows.map((row, rIdx) => (
              <tr key={rIdx} className={rIdx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className="py-1.5 px-2.5 border-r border-slate-100 last:border-r-0 font-mono"
                  >
                    {String(cell ?? '')}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>

      {doc.tableData?.footerNote && (
        <p className="mt-4 pt-3 border-t border-slate-200 text-[11px] text-slate-600">
          {doc.tableData.footerNote}
        </p>
      )}
    </div>
  );
}

function ProductionOrderSheet({
  doc,
  data,
  monochrome,
}: {
  doc: PrintDocumentPayload;
  data: ProductionOrderPrintData;
  monochrome: boolean;
}) {
  const headers = doc.tableData?.headers || [];
  const rows = doc.tableData?.rows || [];
  const isCancelled = data.status === 'cancelled';

  return (
    <div
      className={`mx-auto bg-white p-6 text-xs space-y-4 ${
        monochrome ? 'text-black grayscale' : 'text-slate-900'
      }`}
    >
      {/* Document Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-300 pb-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">
            {doc.organizationName} · Manufacturing Job Sheet
          </p>
          <h3 className="text-base font-bold text-slate-950 mt-0.5">
            Production Order {data.orderNumber}
          </h3>
          <p className="text-[11px] text-slate-600 mt-0.5">
            Output: <strong className="text-slate-900">{data.outputProductName}</strong>
            {data.outputSku ? ` (${data.outputSku})` : ''} · BOM v{data.bomVersion || 1} (
            {data.workflowTypeLabel})
          </p>
        </div>
        <div className="text-right text-[11px] text-slate-600 font-mono">
          {doc.branchLabel && <p className="font-semibold text-slate-800">{doc.branchLabel}</p>}
          <p>Created: {data.createdAtLabel}</p>
          <p>Printed: {new Date().toLocaleString()}</p>
        </div>
      </div>

      {/* Stage Progress Pipeline */}
      <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Production Stage &amp; Progress
            </p>
            <p className="text-xs font-bold text-slate-950 mt-0.5">
              {isCancelled
                ? 'Order Cancelled'
                : `Stage ${data.stepIndex} of ${data.totalSteps}: ${data.stageLabel}`}
            </p>
          </div>
          <span
            className={`px-2.5 py-1 rounded border text-[11px] font-mono font-bold ${
              isCancelled
                ? 'border-rose-300 bg-rose-50 text-rose-800'
                : data.status === 'completed'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-blue-300 bg-blue-50 text-blue-800'
            }`}
          >
            {isCancelled ? 'CANCELLED' : `${data.progressPercent}% COMPLETE`}
          </span>
        </div>

        {/* Progress Bar */}
        <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
          <div
            className={`h-full ${
              isCancelled
                ? 'bg-rose-500'
                : data.status === 'completed'
                  ? 'bg-emerald-600'
                  : 'bg-blue-600'
            }`}
            style={{ width: `${isCancelled ? 100 : data.progressPercent}%` }}
          />
        </div>

        {/* 6-Stage Pipeline Grid */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-1">
          {data.stages.map((st) => {
            const boxStyle =
              st.state === 'done'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : st.state === 'current'
                  ? 'border-blue-500 bg-blue-50 text-blue-950 ring-1 ring-blue-300'
                  : st.state === 'cancelled'
                    ? 'border-slate-200 bg-slate-100 text-slate-400'
                    : 'border-slate-200 bg-white text-slate-500';
            return (
              <div key={st.key} className={`rounded border px-2 py-1.5 ${boxStyle}`}>
                <p className="text-[9.5px] font-mono font-semibold">
                  {st.state === 'done' ? '[✓]' : st.state === 'current' ? '[▶]' : `[${st.stepNumber}]`} Step {st.stepNumber}
                </p>
                <p className="text-[10.5px] font-bold leading-tight mt-0.5">{st.shortLabel}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Quantities, Batch Traceability & Cost Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="border border-slate-200 rounded-lg px-3 py-2">
          <p className="text-[10px] text-slate-500">Planned Output</p>
          <p className="text-xs font-bold tabular-nums text-slate-950 mt-0.5">
            {data.plannedQuantity} {data.unitCode}
          </p>
          <p className="text-[10px] text-slate-500 font-mono">
            {data.batchesMultiplier}× batch (yield {data.batchYieldQuantity})
          </p>
        </div>
        <div className="border border-slate-200 rounded-lg px-3 py-2">
          <p className="text-[10px] text-slate-500">Produced / Wastage</p>
          <p className="text-xs font-bold tabular-nums text-slate-950 mt-0.5">
            {data.producedQuantity} / {data.wastageQuantity} {data.unitCode}
          </p>
          <p className="text-[10px] text-slate-500">
            {data.status === 'completed' ? 'Posted to stock' : 'Pending completion'}
          </p>
        </div>
        <div className="border border-slate-200 rounded-lg px-3 py-2">
          <p className="text-[10px] text-slate-500">Batch / Expiry</p>
          <p className="text-xs font-bold font-mono text-slate-950 mt-0.5">
            {data.batchNumber || 'Unassigned'}
          </p>
          <p className="text-[10px] text-slate-500 font-mono">
            Exp: {data.expiryDate || '—'}
          </p>
        </div>
        <div className="border border-slate-200 rounded-lg px-3 py-2">
          <p className="text-[10px] text-slate-500">Estimated / Actual Cost</p>
          <p className="text-xs font-bold tabular-nums text-slate-950 mt-0.5">
            {data.totalCostFormatted}
          </p>
          <p className="text-[10px] text-slate-500 font-mono">
            Mat {data.materialCostFormatted} · OH {data.overheadCostFormatted}
          </p>
        </div>
      </div>

      {data.notes && (
        <div className="border border-slate-200 rounded-lg px-3 py-2 bg-slate-50/50 text-[11px]">
          <span className="font-semibold text-slate-700">Order Notes: </span>
          <span className="text-slate-600">{data.notes}</span>
        </div>
      )}

      {/* Recipe Components Required */}
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
          Bill of Materials Components Breakdown
        </p>
        <table className="w-full text-left border-collapse border border-slate-200">
          <thead>
            <tr className="bg-slate-900 text-white text-[11px]">
              {headers.map((h) => (
                <th
                  key={h}
                  className="py-2 px-2.5 font-semibold border-r border-slate-700 last:border-r-0"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-[11px]">
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className={rIdx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className="py-1.5 px-2.5 border-r border-slate-100 last:border-r-0 font-mono"
                  >
                    {String(cell ?? '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Floor Sign-Off Strip */}
      <div className="grid grid-cols-3 gap-4 pt-4 border-t border-slate-200 text-[10.5px] text-slate-600">
        <div>
          <p className="font-semibold text-slate-700">Prepared / Planned By</p>
          <div className="mt-5 border-b border-slate-400" />
        </div>
        <div>
          <p className="font-semibold text-slate-700">Approved By</p>
          <div className="mt-5 border-b border-slate-400" />
        </div>
        <div>
          <p className="font-semibold text-slate-700">Production Supervisor / QC</p>
          <div className="mt-5 border-b border-slate-400" />
        </div>
      </div>
    </div>
  );
}

export function PrintOptionsModal({ open, onClose, document: doc }: PrintOptionsModalProps) {
  const { notify } = useToast();
  const [paperPreset, setPaperPreset] = useState<PrintPaperPreset>('a4_portrait');
  const [copies, setCopies] = useState(1);
  const [monochrome, setMonochrome] = useState(false);
  const [printBlocked, setPrintBlocked] = useState(false);

  const isEmbeddedIframe = useMemo(() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const paperOptions = useMemo(() => {
    if (!doc) return PAPER_OPTIONS_BY_KIND.report;
    return PAPER_OPTIONS_BY_KIND[doc.kind];
  }, [doc]);

  useEffect(() => {
    if (!open || !doc) return;
    if (doc.kind === 'receipt') {
      setPaperPreset('thermal_80');
      setMonochrome(true);
    } else if (doc.kind === 'barcode_labels') {
      setPaperPreset(
        doc.barcodeData?.config.layout === 'thermal_roll' ? 'thermal_58' : 'a4_portrait'
      );
      setMonochrome(true);
    } else {
      setPaperPreset('a4_portrait');
      setMonochrome(false);
    }
    setCopies(1);
    setPrintBlocked(false);
  }, [open, doc]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined') {
        window.document.body.classList.remove('print-sheet-active');
      }
    };
  }, []);

  if (!open || !doc) return null;

  const activePaperOption =
    paperOptions.find((o) => o.value === paperPreset) || paperOptions[0];

  const handleOpenPrinterDialog = () => {
    setPrintBlocked(false);
    const body = window.document.body;
    body.classList.add('print-sheet-active');

    let cleaned = false;
    let beforePrintFired = false;
    const onBeforePrint = () => {
      beforePrintFired = true;
    };
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      body.classList.remove('print-sheet-active');
      window.removeEventListener('afterprint', cleanup);
      window.removeEventListener('beforeprint', onBeforePrint);
    };

    window.addEventListener('beforeprint', onBeforePrint, { once: true });
    window.addEventListener('afterprint', cleanup);
    const safetyTimer = window.setTimeout(cleanup, 60000);

    try {
      const start = performance.now();
      window.print();
      const elapsed = performance.now() - start;

      if (!beforePrintFired && elapsed < 80) {
        window.clearTimeout(safetyTimer);
        cleanup();
        setPrintBlocked(true);
        notify(
          'info',
          'Preview Window Restricted Print Popup',
          'This embedded preview blocks browser print dialogs. Open in a full browser tab to select your printer.'
        );
      }
    } catch (err) {
      window.clearTimeout(safetyTimer);
      cleanup();
      setPrintBlocked(true);
      notify(
        'error',
        'Printer Dialog Blocked',
        err instanceof Error
          ? err.message
          : 'Browser blocked printing in this preview; open the app in a full browser tab.'
      );
    }
  };

  const handleDownloadPdf = () => {
    if (!doc.tableData) return;
    const isLandscape = paperPreset.includes('landscape');
    const paperFormat = paperPreset.startsWith('letter') ? 'letter' : 'a4';
    downloadStructuredPdf({
      title: doc.title,
      organizationName: doc.organizationName,
      subtitle: [doc.branchLabel, doc.subtitle].filter(Boolean).join(' · ') || undefined,
      filename: doc.tableData.filename || 'print_document',
      paperFormat,
      orientation: isLandscape ? 'landscape' : 'portrait',
      summaryItems: doc.summaryItems,
      headers: doc.tableData.headers,
      rows: doc.tableData.rows,
      wrapCells: true,
      footerNote: doc.tableData.footerNote,
    });
  };

  const copyCount = Math.max(1, Math.min(10, Math.round(copies) || 1));

  const renderSingleSheet = () => {
    if (doc.kind === 'receipt' && doc.receiptData) {
      return (
        <ReceiptSheet
          data={doc.receiptData}
          paperPreset={paperPreset}
          monochrome={monochrome}
        />
      );
    }
    if (doc.kind === 'barcode_labels' && doc.barcodeData) {
      return (
        <BarcodeLabelsSheet
          organization={doc.barcodeData.organization}
          items={doc.barcodeData.items}
          config={doc.barcodeData.config}
          monochrome={monochrome}
        />
      );
    }
    if (doc.kind === 'production_order' && doc.productionOrderData) {
      return (
        <ProductionOrderSheet
          doc={doc}
          data={doc.productionOrderData}
          monochrome={monochrome}
        />
      );
    }
    return <TabularDocumentSheet doc={doc} monochrome={monochrome} />;
  };

  const printPortal = createPortal(
    <div id="ledgerbranch-print-sheet" className="hidden print:block bg-white text-black">
      <style>{`
        @page {
          size: ${activePaperOption.pageCss};
          margin: ${(doc.kind === 'receipt' && paperPreset !== 'a4_portrait') || (doc.kind === 'barcode_labels' && paperPreset === 'thermal_58') ? '3mm' : '12mm'};
        }
      `}</style>
      {Array.from({ length: copyCount }).map((_, idx) => (
        <div
          key={idx}
          style={idx < copyCount - 1 ? { breakAfter: 'page', pageBreakAfter: 'always' } : undefined}
        >
          {renderSingleSheet()}
        </div>
      ))}
    </div>,
    window.document.body
  );

  return (
    <>
      {printPortal}
      <div
        className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-[#0B1320]/72 p-4"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="print-options-title"
          className="w-full max-w-3xl rounded-2xl bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 max-h-[92vh] flex flex-col shadow-[0_24px_64px_-20px_rgba(15,23,42,0.45)] overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="shrink-0 flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-[#0F1F38] to-[#1E3352] text-white border-b border-white/10">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-[#2563EB] shadow-sm shadow-blue-900/40 text-white flex items-center justify-center shrink-0">
                <Printer className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3
                  id="print-options-title"
                  className="text-[14px] font-bold tracking-tight text-white truncate"
                >
                  Print Options — {doc.title}
                </h3>
                <p className="text-[11px] text-slate-300 truncate">
                  Configure paper size, copies, and select a printer in the system print dialog
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors shrink-0"
              aria-label="Close print options"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body: Options + Live Preview */}
          <div className="grid grid-cols-1 md:grid-cols-5 flex-1 min-h-0 overflow-hidden">
            {/* Left Settings Panel */}
            <div className="md:col-span-2 p-5 border-b md:border-b-0 md:border-r border-[#E2E8F0] dark:border-slate-800 space-y-4 overflow-y-auto bg-white/80 dark:bg-[#111C2E]">
              <div>
                <label
                  htmlFor="print-paper-preset"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Paper Size &amp; Layout
                </label>
                <select
                  id="print-paper-preset"
                  value={paperPreset}
                  onChange={(e) => setPaperPreset(e.target.value as PrintPaperPreset)}
                  className="w-full px-3 py-2 text-xs border border-[#DCE4F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                >
                  {paperOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="print-copies"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Copies
                  </label>
                  <input
                    id="print-copies"
                    type="number"
                    min={1}
                    max={10}
                    value={copies}
                    onChange={(e) =>
                      setCopies(Math.max(1, Math.min(10, Number(e.target.value) || 1)))
                    }
                    className="w-full px-3 py-2 text-xs border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] rounded-xl font-mono text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                  />
                </div>
                <div className="flex items-end">
                  <label className="w-full flex items-center gap-2 px-3 py-2 border border-[#DCE4F0] dark:border-slate-700 rounded-xl text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none hover:bg-[#F8FAFC] dark:hover:bg-slate-800/60 transition-colors">
                    <input
                      type="checkbox"
                      checked={monochrome}
                      onChange={(e) => setMonochrome(e.target.checked)}
                      className="rounded border-[#DCE4F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
                    />
                    <span>B&amp;W Mode</span>
                  </label>
                </div>
              </div>

              {(printBlocked || isEmbeddedIframe) && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 p-3 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                      <p className="font-semibold">
                        {printBlocked
                          ? 'Preview frame blocked the browser print popup'
                          : 'Running inside an embedded preview'}
                      </p>
                      <p className="mt-0.5 text-amber-800 dark:text-amber-300/90">
                        Browser security inside embedded frames can block the OS printer popup. To
                        select your hardware printer, open the app in a full browser tab.
                      </p>
                    </div>
                  </div>
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#0B1320] border border-amber-300 dark:border-amber-700 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-slate-800"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Open App in Full Browser Tab
                  </a>
                </div>
              )}
            </div>

            {/* Right Live Preview Panel */}
            <div className="md:col-span-3 bg-[#F1F5F9] dark:bg-[#0B1320] p-4 overflow-y-auto flex flex-col">
              <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-2">
                <span className="font-medium">Print Preview ({activePaperOption.label})</span>
                {copyCount > 1 && <span className="font-mono">{copyCount} copies</span>}
              </div>
              <div className="flex-1 overflow-auto rounded-xl border border-[#DCE4F0] dark:border-slate-700 bg-white shadow-sm">
                {renderSingleSheet()}
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0E1729]">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-xl border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors"
            >
              Cancel
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {doc.tableData && (
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-[#2563EB] text-xs font-semibold text-[#0F172A] dark:text-white transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                  Download PDF
                </button>
              )}
              <button
                type="button"
                onClick={handleOpenPrinterDialog}
                className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-xs font-bold text-white shadow-sm shadow-blue-700/25 transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                Choose Printer &amp; Print
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
