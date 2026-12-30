import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  BarChart3,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Layers,
  Printer,
  X,
} from 'lucide-react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { useToast } from '../contexts/ToastContext';
import { db } from '../lib/firebase';
import { formatDateTime, formatMoney, formatTaxDisplayValue, timestampToDate } from '../lib/money';
import {
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
} from '../lib/paymentBreakdown';
import { getShiftExpenseSummary } from '../lib/shiftExpenses';
import { sanitizeImageSrc } from '../lib/url';
import { fetchSaleItems } from '../services/posService';
import type {
  Branch,
  CashSession,
  CashSessionTransaction,
  Expense,
  Organization,
  Refund,
  Sale,
  SaleItem,
  SystemSettings,
} from '../types/pos';

export type ClosingReportPaperPreset = 'thermal_80' | 'a4_portrait';
export type ShiftReportViewMode = 'eod' | 'sales' | 'combined';

interface CashClosingReportModalProps {
  open: boolean;
  onClose: () => void;
  session: CashSession | null;
  organization: Organization | null;
  branch: Branch | null;
  settings?: SystemSettings | null;
  sales: Sale[];
  refunds: Refund[];
  expenses?: Expense[];
  initialReportTab?: ShiftReportViewMode;
}

interface ShiftMetrics {
  transactionCount: number;
  grossSalesMinor: number;
  discountMinor: number;
  taxMinor: number;
  netSalesMinor: number;
  refundCount: number;
  refundTotalMinor: number;
  byMethod: {
    cash: number;
    mobile_money: number;
    card: number;
    bank_transfer: number;
    split: number;
    credit: number;
    store_credit: number;
  };
  countByMethod: {
    cash: number;
    mobile_money: number;
    card: number;
    bank_transfer: number;
    split: number;
    credit: number;
    store_credit: number;
  };
}

interface ProductSalesAggregate {
  key: string;
  productName: string;
  sku: string;
  unitName?: string;
  quantity: number;
  discountMinor: number;
  taxMinor: number;
  lineTotalMinor: number;
}

const PAYMENT_METHOD_LABELS: Array<{ key: keyof ShiftMetrics['byMethod']; label: string }> = [
  { key: 'cash', label: 'Cash' },
  { key: 'mobile_money', label: 'Mobile Money' },
  { key: 'card', label: 'Card' },
  { key: 'bank_transfer', label: 'Bank Transfer' },
  { key: 'split', label: 'Split Tender' },
  { key: 'credit', label: 'Credit Account' },
  { key: 'store_credit', label: 'Store Credit' },
];

function formatPaymentMethodLabel(method: string): string {
  switch (method) {
    case 'cash':
      return 'Cash';
    case 'mobile_money':
      return 'Mobile Money';
    case 'card':
      return 'Card';
    case 'bank_transfer':
      return 'Bank Transfer';
    case 'split':
      return 'Split';
    case 'credit':
      return 'Credit';
    case 'store_credit':
      return 'Store Credit';
    default:
      return method;
  }
}

function getLogoFormat(src: string | undefined): { isData: boolean; fmt: 'PNG' | 'JPEG' | 'WEBP' } {
  if (!src || !/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(src)) {
    return { isData: false, fmt: 'PNG' };
  }
  if (/image\/(jpeg|jpg)/i.test(src)) return { isData: true, fmt: 'JPEG' };
  if (/image\/webp/i.test(src)) return { isData: true, fmt: 'WEBP' };
  return { isData: true, fmt: 'PNG' };
}

function ClosingReportSheet({
  session,
  organization,
  branch,
  settings,
  metrics,
  drawerMovements,
  shiftExpenses,
  cashDrawerExpensesMinor,
  totalShiftExpensesMinor,
  paperPreset,
  monochrome,
  maskExpectedForOpenBlind,
}: {
  session: CashSession;
  organization: Organization | null;
  branch: Branch | null;
  settings?: SystemSettings | null;
  metrics: ShiftMetrics;
  drawerMovements: CashSessionTransaction[];
  shiftExpenses: Expense[];
  cashDrawerExpensesMinor: number;
  totalShiftExpensesMinor: number;
  paperPreset: ClosingReportPaperPreset;
  monochrome: boolean;
  maskExpectedForOpenBlind: boolean;
}) {
  const sym = organization?.currencySymbol || 'GH₵';
  const safeLogo = sanitizeImageSrc(organization?.logoUrl);
  const taxInclusive = Boolean(settings?.taxIncludedInPrice);
  const taxLabel = `${organization?.taxLabel || 'VAT'}${taxInclusive ? ' Incl.' : ''}`;
  const formattedTaxDisplay = formatTaxDisplayValue({
    taxMinor: metrics.taxMinor,
    currencySymbol: sym,
    defaultTaxRateBps: organization?.defaultTaxRateBps,
    taxDisplayMode: settings?.taxDisplayMode,
  });
  const variance = session.differenceMinor ?? 0;
  const isThermal = paperPreset === 'thermal_80';

  return (
    <div
      className={`mx-auto bg-white ${
        isThermal ? 'max-w-[80mm] p-3.5 text-[11px] font-mono' : 'max-w-[700px] p-6 text-xs'
      } ${monochrome ? 'text-black grayscale' : 'text-slate-900'}`}
    >
      {/* Header */}
      <div className="text-center border-b border-dashed border-slate-400 pb-3 space-y-1">
        {safeLogo && (
          <img
            src={safeLogo}
            alt={organization?.businessName || 'Organization logo'}
            referrerPolicy="no-referrer"
            className={`${isThermal ? 'h-9' : 'h-12'} mx-auto object-contain mb-1.5`}
          />
        )}
        <p className={`${isThermal ? 'text-sm' : 'text-base'} font-bold uppercase text-slate-950`}>
          {organization?.businessName || 'Retail Store'}
        </p>
        {branch && (
          <p className="text-slate-600 font-medium">
            {branch.branchName}
          </p>
        )}
        {branch?.address && <p className="text-[10px] text-slate-500">{branch.address}</p>}
        <p className="pt-1 font-bold tracking-wider uppercase text-slate-900">
          End-of-Day Closing Report
        </p>
      </div>

      {/* Shift Metadata */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Shift ID:</span>
          <span className="font-mono font-semibold">{session.sessionId}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Cashier:</span>
          <span className="font-semibold">{session.cashierName || session.cashierId}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Opened At:</span>
          <span className="tabular-nums">{formatDateTime(session.openedAt)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Closed At:</span>
          <span className="tabular-nums">
            {session.closedAt ? formatDateTime(session.closedAt) : 'Open Shift'}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Status:</span>
          <span className="uppercase font-semibold">{session.status}</span>
        </div>
        {(session.blindClose || maskExpectedForOpenBlind) && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Count Mode:</span>
            <span className="uppercase font-semibold">Blind Close</span>
          </div>
        )}
      </div>

      {/* Cash Drawer Reconciliation */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1">
        <p className="font-bold uppercase text-slate-800 pb-1">Cash Drawer Reconciliation</p>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Opening Float</span>
          <span className="tabular-nums">
            {formatMoney(session.openingBalanceMinor, sym)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">+ Cash Sales</span>
          <span className="tabular-nums">
            {maskExpectedForOpenBlind ? 'Hidden (Blind)' : `+${formatMoney(session.cashSalesMinor, sym)}`}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">+ Drawer Deposits</span>
          <span className="tabular-nums">
            {maskExpectedForOpenBlind ? 'Hidden (Blind)' : `+${formatMoney(session.cashDepositsMinor, sym)}`}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">- Cash Refunds</span>
          <span className="tabular-nums">
            {maskExpectedForOpenBlind ? 'Hidden (Blind)' : `-${formatMoney(session.cashRefundsMinor, sym)}`}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">- Drawer Withdrawals</span>
          <span className="tabular-nums">
            {maskExpectedForOpenBlind ? 'Hidden (Blind)' : `-${formatMoney(session.cashWithdrawalsMinor, sym)}`}
          </span>
        </div>
        {!maskExpectedForOpenBlind && cashDrawerExpensesMinor > 0 && (
          <div className="flex justify-between gap-2 pl-3 text-[10px] text-slate-500">
            <span>Includes Till Cash Expenses</span>
            <span className="tabular-nums">
              {formatMoney(cashDrawerExpensesMinor, sym)}
            </span>
          </div>
        )}
        <div className="flex justify-between gap-2 pt-1 border-t border-slate-200 font-semibold">
          <span>Expected Closing Cash</span>
          <span className="tabular-nums">
            {maskExpectedForOpenBlind
              ? 'Hidden (Blind Close)'
              : formatMoney(session.expectedClosingBalanceMinor, sym)}
          </span>
        </div>
        <div className="flex justify-between gap-2 font-semibold">
          <span>Actual Counted Cash</span>
          <span className="tabular-nums">
            {session.actualClosingBalanceMinor !== undefined
              ? formatMoney(session.actualClosingBalanceMinor, sym)
              : '—'}
          </span>
        </div>
        <div
          className={`flex justify-between gap-2 font-bold pt-1 border-t border-slate-300 ${
            monochrome
              ? 'text-black'
              : maskExpectedForOpenBlind
                ? 'text-slate-700'
                : variance === 0
                  ? 'text-emerald-700'
                  : variance > 0
                    ? 'text-amber-700'
                    : 'text-rose-700'
          }`}
        >
          <span>
            {maskExpectedForOpenBlind
              ? 'Variance'
              : `Variance (${variance === 0 ? 'Balanced' : variance > 0 ? 'Over' : 'Short'})`}
          </span>
          <span className="tabular-nums">
            {maskExpectedForOpenBlind
              ? 'Hidden (Blind Close)'
              : `${variance > 0 ? '+' : ''}${formatMoney(variance, sym)}`}
          </span>
        </div>
      </div>

      {session.closingDenominations && session.closingDenominations.length > 0 && (
        <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1">
          <p className="font-bold uppercase text-slate-800 pb-1">Cash Denomination Count</p>
          {session.closingDenominations.map((den, i) => (
            <div key={`${den.label}-${i}`} className="flex justify-between gap-2 text-[10px]">
              <span className="text-slate-600 font-mono">
                {den.label} × {den.count}
              </span>
              <span className="tabular-nums font-semibold">
                {formatMoney(den.totalMinor, sym)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Shift Sales & Tender Breakdown */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1">
        <p className="font-bold uppercase text-slate-800 pb-1">Shift Sales Summary</p>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Completed Transactions</span>
          <span className="tabular-nums font-semibold">{metrics.transactionCount}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Gross Sales</span>
          <span className="tabular-nums">
            {formatMoney(metrics.grossSalesMinor, sym)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Total Discounts</span>
          <span className="tabular-nums">
            -{formatMoney(metrics.discountMinor, sym)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Tax ({taxLabel})</span>
          <span className="tabular-nums">{formattedTaxDisplay}</span>
        </div>
        <div className="flex justify-between gap-2 font-bold pt-1 border-t border-slate-200">
          <span>Net Shift Sales</span>
          <span className="tabular-nums">{formatMoney(metrics.netSalesMinor, sym)}</span>
        </div>
        <div className="flex justify-between gap-2 text-slate-600 pt-1">
          <span>Processed Refunds ({metrics.refundCount})</span>
          <span className="tabular-nums">
            {formatMoney(metrics.refundTotalMinor, sym)}
          </span>
        </div>
      </div>

      {/* Tender Breakdown */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1">
        <p className="font-bold uppercase text-slate-800 pb-1">Sales by Payment Method</p>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Cash</span>
          <span className="tabular-nums">{formatMoney(metrics.byMethod.cash, sym)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Mobile Money</span>
          <span className="tabular-nums">
            {formatMoney(metrics.byMethod.mobile_money, sym)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Card</span>
          <span className="tabular-nums">{formatMoney(metrics.byMethod.card, sym)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Bank Transfer</span>
          <span className="tabular-nums">
            {formatMoney(metrics.byMethod.bank_transfer, sym)}
          </span>
        </div>
        {metrics.byMethod.split > 0 && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Split Tender</span>
            <span className="tabular-nums">
              {formatMoney(metrics.byMethod.split, sym)}
            </span>
          </div>
        )}
        {metrics.byMethod.credit > 0 && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Credit Account</span>
            <span className="tabular-nums">
              {formatMoney(metrics.byMethod.credit, sym)}
            </span>
          </div>
        )}
        {metrics.byMethod.store_credit > 0 && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Store Credit</span>
            <span className="tabular-nums">
              {formatMoney(metrics.byMethod.store_credit, sym)}
            </span>
          </div>
        )}
      </div>

      {/* Manual Drawer Movements */}
      {drawerMovements.length > 0 && (
        <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1.5">
          <p className="font-bold uppercase text-slate-800">Drawer Deposits &amp; Withdrawals</p>
          <div className="space-y-1">
            {drawerMovements.map((mov) => (
              <div key={mov.transactionId} className="flex justify-between gap-2 text-[10px]">
                <span className="text-slate-600 truncate">
                  {mov.type === 'deposit' ? 'Deposit' : 'Withdrawal'}
                  {mov.notes ? ` · ${mov.notes}` : ''} ({formatDateTime(mov.createdAt)})
                </span>
                <span className="tabular-nums font-semibold shrink-0">
                  {mov.type === 'deposit' ? '+' : '-'}
                  {formatMoney(mov.amountMinor, sym)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Shift & Branch Expenses */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1.5">
        <div className="flex justify-between gap-2">
          <p className="font-bold uppercase text-slate-800">Shift Expenses</p>
          <span className="tabular-nums font-bold">
            -{formatMoney(totalShiftExpensesMinor, sym)}
          </span>
        </div>
        {shiftExpenses.length === 0 ? (
          <p className="text-[10px] text-slate-500">No expenses recorded during this shift.</p>
        ) : (
          <div className="space-y-1">
            {shiftExpenses.map((exp) => (
              <div key={exp.expenseId} className="flex justify-between gap-2 text-[10px]">
                <span className="text-slate-600 truncate">
                  {exp.category} · {exp.description}
                  {exp.paymentSource === 'cash_drawer' && exp.cashDeducted ? ' [Till]' : ''}
                  {exp.approvalStatus === 'pending' ? ' [Pending]' : ''}
                </span>
                <span className="tabular-nums font-semibold shrink-0">
                  -{formatMoney(exp.amountMinor, sym)}
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="flex justify-between gap-2 pt-1 border-t border-slate-200 font-bold">
          <span>Net Shift Sales Less Expenses</span>
          <span className="tabular-nums">
            {formatMoney(metrics.netSalesMinor - totalShiftExpensesMinor, sym)}
          </span>
        </div>
      </div>

      {/* Sign-off Block */}
      <div className="pt-4 space-y-4 text-[10px] text-slate-600">
        <div className="grid grid-cols-2 gap-6 pt-3">
          <div>
            <div className="border-b border-slate-400 h-6" />
            <p className="mt-1 font-medium">Cashier Signature</p>
          </div>
          <div>
            <div className="border-b border-slate-400 h-6" />
            <p className="mt-1 font-medium">Supervisor / Manager Sign-off</p>
          </div>
        </div>
        <p className="text-center text-slate-400 pt-1">
          Printed {new Date().toLocaleString('en-GB')}
        </p>
      </div>
    </div>
  );
}

function ShiftSalesReportSheet({
  session,
  organization,
  branch,
  settings,
  metrics,
  shiftSales,
  productRows,
  totalUnitsSold,
  receiptItemCounts,
  loadingItems,
  paperPreset,
  monochrome,
}: {
  session: CashSession;
  organization: Organization | null;
  branch: Branch | null;
  settings?: SystemSettings | null;
  metrics: ShiftMetrics;
  shiftSales: Sale[];
  productRows: ProductSalesAggregate[];
  totalUnitsSold: number;
  receiptItemCounts: Record<string, number>;
  loadingItems: boolean;
  paperPreset: ClosingReportPaperPreset;
  monochrome: boolean;
}) {
  const sym = organization?.currencySymbol || 'GH₵';
  const safeLogo = sanitizeImageSrc(organization?.logoUrl);
  const taxInclusive = Boolean(settings?.taxIncludedInPrice);
  const taxLabel = `${organization?.taxLabel || 'VAT'}${taxInclusive ? ' Incl.' : ''}`;
  const formattedTaxDisplay = formatTaxDisplayValue({
    taxMinor: metrics.taxMinor,
    currencySymbol: sym,
    defaultTaxRateBps: organization?.defaultTaxRateBps,
    taxDisplayMode: settings?.taxDisplayMode,
  });
  const isThermal = paperPreset === 'thermal_80';
  const avgReceiptMinor =
    metrics.transactionCount > 0 ? Math.round(metrics.netSalesMinor / metrics.transactionCount) : 0;
  const netCollectedMinor = metrics.netSalesMinor - metrics.refundTotalMinor;

  return (
    <div
      className={`mx-auto bg-white ${
        isThermal ? 'max-w-[80mm] p-3.5 text-[11px] font-mono' : 'max-w-[700px] p-6 text-xs'
      } ${monochrome ? 'text-black grayscale' : 'text-slate-900'}`}
    >
      {/* Header */}
      <div className="text-center border-b border-dashed border-slate-400 pb-3 space-y-1">
        {safeLogo && (
          <img
            src={safeLogo}
            alt={organization?.businessName || 'Organization logo'}
            referrerPolicy="no-referrer"
            className={`${isThermal ? 'h-9' : 'h-12'} mx-auto object-contain mb-1.5`}
          />
        )}
        <p className={`${isThermal ? 'text-sm' : 'text-base'} font-bold uppercase text-slate-950`}>
          {organization?.businessName || 'Retail Store'}
        </p>
        {branch && (
          <p className="text-slate-600 font-medium">
            {branch.branchName}
          </p>
        )}
        {branch?.address && <p className="text-[10px] text-slate-500">{branch.address}</p>}
        <p className="pt-1 font-bold tracking-wider uppercase text-slate-900">
          Cashier Shift Sales Report
        </p>
      </div>

      {/* Metadata */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Shift ID:</span>
          <span className="font-mono font-semibold">{session.sessionId}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Cashier:</span>
          <span className="font-semibold">{session.cashierName || session.cashierId}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Shift Window:</span>
          <span className="tabular-nums text-right">
            {formatDateTime(session.openedAt)} →{' '}
            {session.closedAt ? formatDateTime(session.closedAt) : 'Active'}
          </span>
        </div>
      </div>

      {/* Sales Performance Summary */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1">
        <p className="font-bold uppercase text-slate-800 pb-1">Sales Performance</p>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Completed Receipts</span>
          <span className="tabular-nums font-semibold">{metrics.transactionCount}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Total Units Sold</span>
          <span className="tabular-nums font-semibold">
            {loadingItems ? '...' : totalUnitsSold}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Average Receipt Value</span>
          <span className="tabular-nums">{formatMoney(avgReceiptMinor, sym)}</span>
        </div>
        <div className="flex justify-between gap-2 pt-1 border-t border-slate-200">
          <span className="text-slate-600">Gross Sales</span>
          <span className="tabular-nums">{formatMoney(metrics.grossSalesMinor, sym)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Discounts Granted</span>
          <span className="tabular-nums">-{formatMoney(metrics.discountMinor, sym)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Tax ({taxLabel})</span>
          <span className="tabular-nums">{formattedTaxDisplay}</span>
        </div>
        <div className="flex justify-between gap-2 font-bold pt-1 border-t border-slate-200">
          <span>Net Shift Sales</span>
          <span className="tabular-nums">{formatMoney(metrics.netSalesMinor, sym)}</span>
        </div>
        <div className="flex justify-between gap-2 text-slate-600">
          <span>Processed Refunds ({metrics.refundCount})</span>
          <span className="tabular-nums">-{formatMoney(metrics.refundTotalMinor, sym)}</span>
        </div>
        <div className="flex justify-between gap-2 font-bold pt-1 border-t border-slate-300">
          <span>Net Collected After Refunds</span>
          <span className="tabular-nums">{formatMoney(netCollectedMinor, sym)}</span>
        </div>
      </div>

      {/* Payment Method Breakdown */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1">
        <p className="font-bold uppercase text-slate-800 pb-1">Sales by Payment Method</p>
        {PAYMENT_METHOD_LABELS.filter(
          ({ key }) => metrics.byMethod[key] > 0 || metrics.countByMethod[key] > 0 || key === 'cash'
        ).map(({ key, label }) => (
          <div key={key} className="flex justify-between gap-2">
            <span className="text-slate-600">
              {label} ({metrics.countByMethod[key]})
            </span>
            <span className="tabular-nums font-semibold">
              {formatMoney(metrics.byMethod[key], sym)}
            </span>
          </div>
        ))}
      </div>

      {/* Itemized Products Sold */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1.5">
        <div className="flex justify-between gap-2">
          <p className="font-bold uppercase text-slate-800">Items Sold Summary</p>
          <span className="text-[10px] font-mono text-slate-500">
            {productRows.length} SKU{productRows.length === 1 ? '' : 's'}
          </span>
        </div>
        {loadingItems ? (
          <p className="text-[10px] text-slate-500">Loading sold item details...</p>
        ) : productRows.length === 0 ? (
          <p className="text-[10px] text-slate-500">No sold items recorded during this shift.</p>
        ) : isThermal ? (
          <div className="space-y-1.5">
            {productRows.map((item) => (
              <div key={item.key} className="text-[10px] border-b border-slate-100 pb-1 last:border-b-0">
                <div className="flex justify-between gap-2 font-semibold">
                  <span className="truncate">{item.productName}</span>
                  <span className="tabular-nums shrink-0">
                    {formatMoney(item.lineTotalMinor, sym)}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-slate-500 font-mono">
                  <span>
                    {item.sku} · Qty: {item.quantity}
                    {item.unitName ? ` ${item.unitName}` : ''}
                  </span>
                  {item.discountMinor > 0 && (
                    <span>Disc: -{formatMoney(item.discountMinor, sym)}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-slate-300 text-slate-600 uppercase text-[10px]">
                <th className="text-left py-1 font-semibold">Product</th>
                <th className="text-left py-1 font-semibold">SKU</th>
                <th className="text-right py-1 font-semibold">Qty</th>
                <th className="text-right py-1 font-semibold">Discount</th>
                <th className="text-right py-1 font-semibold">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {productRows.map((item) => (
                <tr key={item.key}>
                  <td className="py-1 pr-2 font-medium text-slate-900">
                    {item.productName}
                    {item.unitName ? (
                      <span className="text-[10px] text-slate-500"> ({item.unitName})</span>
                    ) : null}
                  </td>
                  <td className="py-1 pr-2 font-mono text-[10px] text-slate-500">{item.sku}</td>
                  <td className="py-1 text-right tabular-nums font-semibold">
                    {item.quantity}
                  </td>
                  <td className="py-1 text-right tabular-nums text-slate-600">
                    {item.discountMinor > 0 ? `-${formatMoney(item.discountMinor, sym)}` : '—'}
                  </td>
                  <td className="py-1 text-right tabular-nums font-semibold">
                    {formatMoney(item.lineTotalMinor, sym)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Receipt-by-Receipt Sales Log */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1.5">
        <div className="flex justify-between gap-2">
          <p className="font-bold uppercase text-slate-800">Receipt Sales Log</p>
          <span className="text-[10px] font-mono text-slate-500">{shiftSales.length} receipts</span>
        </div>
        {shiftSales.length === 0 ? (
          <p className="text-[10px] text-slate-500">No sales completed during this shift.</p>
        ) : isThermal ? (
          <div className="space-y-1.5">
            {shiftSales.map((sale) => (
              <div key={sale.saleId} className="text-[10px] border-b border-slate-100 pb-1 last:border-b-0">
                <div className="flex justify-between gap-2 font-semibold">
                  <span className="font-mono">{sale.transactionNumber || sale.saleId}</span>
                  <span className="tabular-nums">{formatMoney(sale.totalMinor, sym)}</span>
                </div>
                <div className="flex justify-between gap-2 text-slate-500">
                  <span className="truncate">
                    {formatSalePaymentSummary(sale)}
                    {sale.customerName ? ` · ${sale.customerName}` : ''}
                    {receiptItemCounts[sale.saleId] ? ` · ${receiptItemCounts[sale.saleId]} qty` : ''}
                  </span>
                  <span className="font-mono shrink-0">{formatDateTime(sale.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-slate-300 text-slate-600 uppercase text-[10px]">
                <th className="text-left py-1 font-semibold">Receipt #</th>
                <th className="text-left py-1 font-semibold">Time</th>
                <th className="text-left py-1 font-semibold">Customer</th>
                <th className="text-left py-1 font-semibold">Tender</th>
                <th className="text-right py-1 font-semibold">Qty</th>
                <th className="text-right py-1 font-semibold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shiftSales.map((sale) => (
                <tr key={sale.saleId}>
                  <td className="py-1 pr-2 font-mono font-semibold text-slate-900">
                    {sale.transactionNumber || sale.saleId}
                  </td>
                  <td className="py-1 pr-2 font-mono text-[10px] text-slate-600">
                    {formatDateTime(sale.createdAt)}
                  </td>
                  <td className="py-1 pr-2 text-slate-700 truncate max-w-[120px]">
                    {sale.customerName || 'Walk-in'}
                  </td>
                  <td className="py-1 pr-2 text-slate-700">
                    {formatSalePaymentSummary(sale)}
                  </td>
                  <td className="py-1 text-right tabular-nums text-slate-600">
                    {receiptItemCounts[sale.saleId] ?? '—'}
                  </td>
                  <td className="py-1 text-right tabular-nums font-semibold">
                    {formatMoney(sale.totalMinor, sym)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Sign-off Block */}
      <div className="pt-4 space-y-4 text-[10px] text-slate-600">
        <div className="grid grid-cols-2 gap-6 pt-3">
          <div>
            <div className="border-b border-slate-400 h-6" />
            <p className="mt-1 font-medium">Cashier Signature</p>
          </div>
          <div>
            <div className="border-b border-slate-400 h-6" />
            <p className="mt-1 font-medium">Supervisor / Manager Sign-off</p>
          </div>
        </div>
        <p className="text-center text-slate-400 pt-1">
          Printed {new Date().toLocaleString('en-GB')}
        </p>
      </div>
    </div>
  );
}

export function CashClosingReportModal({
  open,
  onClose,
  session,
  organization,
  branch,
  settings,
  sales,
  refunds,
  expenses = [],
  initialReportTab = 'eod',
}: CashClosingReportModalProps) {
  const { notify } = useToast();
  const [reportType, setReportType] = useState<ShiftReportViewMode>(initialReportTab);
  const [paperPreset, setPaperPreset] = useState<ClosingReportPaperPreset>('thermal_80');
  const [monochrome, setMonochrome] = useState(true);
  const [printBlocked, setPrintBlocked] = useState(false);
  const [drawerMovements, setDrawerMovements] = useState<CashSessionTransaction[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(false);
  const [saleItemsBySaleId, setSaleItemsBySaleId] = useState<Record<string, SaleItem[]>>({});
  const [loadingSaleItems, setLoadingSaleItems] = useState(false);

  const isEmbeddedIframe = useMemo(() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  useEffect(() => {
    if (open) {
      setReportType(initialReportTab);
    }
  }, [open, initialReportTab, session?.sessionId]);

  const { shiftSales, metrics } = useMemo(() => {
    const empty: ShiftMetrics = {
      transactionCount: 0,
      grossSalesMinor: 0,
      discountMinor: 0,
      taxMinor: 0,
      netSalesMinor: 0,
      refundCount: 0,
      refundTotalMinor: 0,
      byMethod: {
        cash: 0,
        mobile_money: 0,
        card: 0,
        bank_transfer: 0,
        split: 0,
        credit: 0,
        store_credit: 0,
      },
      countByMethod: {
        cash: 0,
        mobile_money: 0,
        card: 0,
        bank_transfer: 0,
        split: 0,
        credit: 0,
        store_credit: 0,
      },
    };
    if (!session) return { shiftSales: [] as Sale[], metrics: empty };

    const openedMs = timestampToDate(session.openedAt).getTime();
    const closedMs = session.closedAt ? timestampToDate(session.closedAt).getTime() : Date.now();
    const windowEnd = closedMs > 0 ? closedMs + 5000 : Date.now() + 5000;

    const matchedSales: Sale[] = [];
    for (const s of sales) {
      if (s.branchId !== session.branchId || s.saleStatus === 'cancelled') continue;
      const saleMs = timestampToDate(s.createdAt).getTime();
      const matchesSession =
        s.cashSessionId === session.sessionId ||
        (!s.cashSessionId &&
          s.cashierId === session.cashierId &&
          openedMs > 0 &&
          saleMs >= openedMs &&
          saleMs <= windowEnd);
      if (!matchesSession) continue;

      matchedSales.push(s);
      empty.transactionCount += 1;
      empty.grossSalesMinor += s.subtotalMinor || 0;
      empty.discountMinor += s.discountMinor || 0;
      empty.taxMinor += s.taxMinor || 0;
      empty.netSalesMinor += s.totalMinor || 0;

      const breakdown = getSalePaymentBreakdown(s);
      const countedMethods = new Set<keyof ShiftMetrics['byMethod']>();
      for (const entry of breakdown) {
        const key =
          entry.method === 'gift_card'
            ? 'store_credit'
            : (entry.method as keyof ShiftMetrics['byMethod']);
        if (key in empty.byMethod) {
          empty.byMethod[key] += entry.amountMinor || 0;
          if (!countedMethods.has(key)) {
            empty.countByMethod[key] += 1;
            countedMethods.add(key);
          }
        } else {
          empty.byMethod.split += entry.amountMinor || 0;
          if (!countedMethods.has('split')) {
            empty.countByMethod.split += 1;
            countedMethods.add('split');
          }
        }
      }
    }

    matchedSales.sort(
      (a, b) => timestampToDate(a.createdAt).getTime() - timestampToDate(b.createdAt).getTime()
    );

    for (const r of refunds) {
      if (r.branchId !== session.branchId || r.status !== 'processed') continue;
      const refMs = timestampToDate(r.createdAt).getTime();
      if (openedMs > 0 && refMs >= openedMs && refMs <= windowEnd) {
        empty.refundCount += 1;
        empty.refundTotalMinor += r.refundTotalMinor || 0;
      }
    }

    return { shiftSales: matchedSales, metrics: empty };
  }, [session, sales, refunds]);

  useEffect(() => {
    if (!open || !session) return;
    let active = true;
    setLoadingMovements(true);
    setPrintBlocked(false);

    getDocs(
      query(
        collection(db, 'cashSessions', session.sessionId, 'transactions'),
        where('organizationId', '==', session.organizationId)
      )
    )
      .then((snap) => {
        if (!active) return;
        const rows = snap.docs
          .map((d) => d.data() as CashSessionTransaction)
          .filter((t) => t.type === 'deposit' || t.type === 'withdrawal')
          .sort(
            (a, b) =>
              timestampToDate(a.createdAt).getTime() - timestampToDate(b.createdAt).getTime()
          );
        setDrawerMovements(rows);
      })
      .catch(() => {
        if (active) setDrawerMovements([]);
      })
      .finally(() => {
        if (active) setLoadingMovements(false);
      });

    return () => {
      active = false;
    };
  }, [open, session]);

  useEffect(() => {
    if (!open || !session) return;
    if (shiftSales.length === 0) {
      setSaleItemsBySaleId({});
      setLoadingSaleItems(false);
      return;
    }
    let active = true;
    setLoadingSaleItems(true);

    (async () => {
      const nextMap: Record<string, SaleItem[]> = {};
      const chunkSize = 8;
      for (let i = 0; i < shiftSales.length; i += chunkSize) {
        if (!active) return;
        const chunk = shiftSales.slice(i, i + chunkSize);
        const results = await Promise.all(
          chunk.map(async (sale) => {
            try {
              const items = await fetchSaleItems(sale.saleId, session.organizationId);
              return { saleId: sale.saleId, items };
            } catch {
              return { saleId: sale.saleId, items: [] as SaleItem[] };
            }
          })
        );
        for (const r of results) {
          nextMap[r.saleId] = r.items;
        }
      }
      if (active) {
        setSaleItemsBySaleId(nextMap);
      }
    })()
      .catch(() => {
        if (active) setSaleItemsBySaleId({});
      })
      .finally(() => {
        if (active) setLoadingSaleItems(false);
      });

    return () => {
      active = false;
    };
  }, [open, session, shiftSales]);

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

  const { productRows, totalUnitsSold, receiptItemCounts } = useMemo(() => {
    const productMap = new Map<string, ProductSalesAggregate>();
    const countsBySale: Record<string, number> = {};
    let totalUnits = 0;

    for (const sale of shiftSales) {
      const items = saleItemsBySaleId[sale.saleId] || [];
      let saleQty = 0;
      for (const item of items) {
        const qty = Number(item.quantity) || 0;
        saleQty += qty;
        totalUnits += qty;
        const key = `${item.productId || item.sku || item.productName}::${item.unitName || ''}`;
        const existing = productMap.get(key);
        if (existing) {
          existing.quantity += qty;
          existing.discountMinor += item.discountMinor || 0;
          existing.taxMinor += item.taxMinor || 0;
          existing.lineTotalMinor += item.lineTotalMinor || 0;
        } else {
          productMap.set(key, {
            key,
            productName: item.productName,
            sku: item.sku || '—',
            unitName: item.unitName,
            quantity: qty,
            discountMinor: item.discountMinor || 0,
            taxMinor: item.taxMinor || 0,
            lineTotalMinor: item.lineTotalMinor || 0,
          });
        }
      }
      if (saleQty > 0) {
        countsBySale[sale.saleId] = saleQty;
      }
    }

    const sortedProducts = Array.from(productMap.values()).sort(
      (a, b) => b.lineTotalMinor - a.lineTotalMinor || b.quantity - a.quantity
    );

    return {
      productRows: sortedProducts,
      totalUnitsSold: totalUnits,
      receiptItemCounts: countsBySale,
    };
  }, [shiftSales, saleItemsBySaleId]);

  const { shiftExpenses, cashDrawerExpensesMinor, totalShiftExpensesMinor } = useMemo(
    () => getShiftExpenseSummary(session, expenses),
    [session, expenses]
  );

  if (!open || !session) return null;

  const sym = organization?.currencySymbol || 'GH₵';
  const maskExpectedForOpenBlind =
    session.status === 'open' && Boolean(settings?.blindCloseEnabled);
  const taxInclusive = Boolean(settings?.taxIncludedInPrice);
  const taxLabel = `${organization?.taxLabel || 'VAT'}${taxInclusive ? ' Incl.' : ''}`;
  const formattedTaxDisplay = formatTaxDisplayValue({
    taxMinor: metrics.taxMinor,
    currencySymbol: sym,
    defaultTaxRateBps: organization?.defaultTaxRateBps,
    taxDisplayMode: settings?.taxDisplayMode,
  });

  const includeEod = reportType === 'eod' || reportType === 'combined';
  const includeSales = reportType === 'sales' || reportType === 'combined';

  const handlePrint = () => {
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
          'This embedded preview blocks browser print dialogs. Use Download PDF or open in a full browser tab.'
        );
      }
    } catch (err) {
      window.clearTimeout(safetyTimer);
      cleanup();
      setPrintBlocked(true);
      notify(
        'error',
        'Printer Dialog Blocked',
        err instanceof Error ? err.message : 'Unable to open browser printer dialog.'
      );
    }
  };

  const handleDownloadPdf = async () => {
    const { jsPDF } = await import('jspdf');
    const safeLogo = sanitizeImageSrc(organization?.logoUrl);
    const { isData, fmt } = getLogoFormat(safeLogo || undefined);
    const variance = session.differenceMinor ?? 0;
    const closedLabel = session.closedAt
      ? formatDateTime(session.closedAt)
      : 'Open Shift';
    const avgReceiptMinor =
      metrics.transactionCount > 0
        ? Math.round(metrics.netSalesMinor / metrics.transactionCount)
        : 0;
    const netCollectedMinor = metrics.netSalesMinor - metrics.refundTotalMinor;

    const filePrefix =
      reportType === 'eod'
        ? 'closing-report'
        : reportType === 'sales'
          ? 'shift-sales-report'
          : 'eod-and-sales-report';

    if (paperPreset === 'a4_portrait') {
      const docPdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
      const pageW = docPdf.internal.pageSize.getWidth();
      const margin = 44;
      let y = 44;

      const drawHeader = (docTitle: string) => {
        if (isData && safeLogo) {
          try {
            docPdf.addImage(safeLogo, fmt, pageW / 2 - 22, y - 10, 44, 44);
            y += 44;
          } catch {
            // Ignore unreadable image dimensions
          }
        }

        docPdf.setFont('helvetica', 'bold');
        docPdf.setFontSize(15);
        docPdf.text(organization?.businessName || 'Retail Store', pageW / 2, y, { align: 'center' });
        y += 16;

        docPdf.setFont('helvetica', 'normal');
        docPdf.setFontSize(10);
        if (branch) {
          docPdf.text(branch.branchName, pageW / 2, y, {
            align: 'center',
          });
          y += 14;
        }

        docPdf.setFont('helvetica', 'bold');
        docPdf.setFontSize(11);
        docPdf.text(docTitle, pageW / 2, y, { align: 'center' });
        y += 16;

        docPdf.setDrawColor(203, 213, 225);
        docPdf.line(margin, y, pageW - margin, y);
        y += 18;

        docPdf.setFont('helvetica', 'normal');
        docPdf.setFontSize(10);
        docPdf.text(`Shift ID: ${session.sessionId}`, margin, y);
        docPdf.text(`Status: ${session.status.toUpperCase()}`, pageW - margin, y, { align: 'right' });
        y += 14;
        docPdf.text(`Cashier: ${session.cashierName || session.cashierId}`, margin, y);
        docPdf.text(`Opened: ${formatDateTime(session.openedAt)}`, pageW - margin, y, {
          align: 'right',
        });
        y += 14;
        docPdf.text(`Closed: ${closedLabel}`, pageW - margin, y, { align: 'right' });
        y += 20;
      };

      const drawSection = (title: string, rows: Array<[string, string]>) => {
        if (y > 720) {
          docPdf.addPage();
          y = 48;
        }
        docPdf.setFillColor(241, 245, 249);
        docPdf.rect(margin, y, pageW - margin * 2, 20, 'F');
        docPdf.setFont('helvetica', 'bold');
        docPdf.setFontSize(10);
        docPdf.text(title, margin + 8, y + 14);
        y += 28;

        docPdf.setFont('helvetica', 'normal');
        for (const [label, val] of rows) {
          if (y > 760) {
            docPdf.addPage();
            y = 48;
          }
          docPdf.text(label, margin + 8, y);
          docPdf.text(val, pageW - margin - 8, y, { align: 'right' });
          y += 15;
        }
        y += 10;
      };

      const drawSignatures = () => {
        if (y > 720) {
          docPdf.addPage();
          y = 48;
        }
        y += 14;
        docPdf.line(margin, y, margin + 180, y);
        docPdf.line(pageW - margin - 180, y, pageW - margin, y);
        y += 14;
        docPdf.setFontSize(9);
        docPdf.text('Cashier Signature', margin, y);
        docPdf.text('Supervisor Sign-off', pageW - margin - 180, y);
      };

      if (includeEod) {
        drawHeader('END-OF-DAY CLOSING REPORT');

        drawSection('Cash Drawer Reconciliation', [
          ['Opening Float', formatMoney(session.openingBalanceMinor, sym)],
          [
            '+ Cash Sales',
            maskExpectedForOpenBlind ? 'Hidden (Blind)' : `+${formatMoney(session.cashSalesMinor, sym)}`,
          ],
          [
            '+ Drawer Deposits',
            maskExpectedForOpenBlind ? 'Hidden (Blind)' : `+${formatMoney(session.cashDepositsMinor, sym)}`,
          ],
          [
            '- Cash Refunds',
            maskExpectedForOpenBlind ? 'Hidden (Blind)' : `-${formatMoney(session.cashRefundsMinor, sym)}`,
          ],
          [
            '- Drawer Withdrawals',
            maskExpectedForOpenBlind ? 'Hidden (Blind)' : `-${formatMoney(session.cashWithdrawalsMinor, sym)}`,
          ],
          [
            'Expected Closing Cash',
            maskExpectedForOpenBlind
              ? 'Hidden (Blind Close)'
              : formatMoney(session.expectedClosingBalanceMinor, sym),
          ],
          [
            'Actual Counted Cash',
            session.actualClosingBalanceMinor !== undefined
              ? formatMoney(session.actualClosingBalanceMinor, sym)
              : '—',
          ],
          ...(session.blindClose || maskExpectedForOpenBlind
            ? [['Closing Mode', 'Blind Count'] as [string, string]]
            : []),
          [
            maskExpectedForOpenBlind
              ? 'Variance'
              : `Variance (${variance === 0 ? 'Balanced' : variance > 0 ? 'Over' : 'Short'})`,
            maskExpectedForOpenBlind
              ? 'Hidden (Blind Close)'
              : `${variance > 0 ? '+' : ''}${formatMoney(variance, sym)}`,
          ],
        ]);

        if (session.closingDenominations && session.closingDenominations.length > 0) {
          drawSection(
            'Cash Denomination Count',
            session.closingDenominations.map((den): [string, string] => [
              `${den.label} × ${den.count}`,
              formatMoney(den.totalMinor, sym),
            ])
          );
        }

        drawSection('Shift Sales & Tender Summary', [
          ['Completed Transactions', String(metrics.transactionCount)],
          ['Gross Sales', formatMoney(metrics.grossSalesMinor, sym)],
          ['Discounts', `-${formatMoney(metrics.discountMinor, sym)}`],
          [`Tax (${taxLabel})`, formattedTaxDisplay],
          ['Net Shift Sales', formatMoney(metrics.netSalesMinor, sym)],
          [`Processed Refunds (${metrics.refundCount})`, formatMoney(metrics.refundTotalMinor, sym)],
          ['Cash Sales Total', formatMoney(metrics.byMethod.cash, sym)],
          ['Mobile Money Sales', formatMoney(metrics.byMethod.mobile_money, sym)],
          ['Card Sales', formatMoney(metrics.byMethod.card, sym)],
          ['Bank Transfer Sales', formatMoney(metrics.byMethod.bank_transfer, sym)],
          ...(metrics.byMethod.credit > 0
            ? [['Credit Account Sales', formatMoney(metrics.byMethod.credit, sym)] as [string, string]]
            : []),
          ...(metrics.byMethod.store_credit > 0
            ? [['Store Credit Sales', formatMoney(metrics.byMethod.store_credit, sym)] as [string, string]]
            : []),
        ]);

        if (drawerMovements.length > 0) {
          drawSection(
            'Manual Drawer Movements',
            drawerMovements.map((m) => [
              `${m.type === 'deposit' ? 'Deposit' : 'Withdrawal'}${m.notes ? ` (${m.notes})` : ''}`.slice(
                0,
                54
              ),
              `${m.type === 'deposit' ? '+' : '-'}${formatMoney(m.amountMinor, sym)}`,
            ])
          );
        }

        drawSection('Shift Expenses Summary', [
          ...(shiftExpenses.length > 0
            ? shiftExpenses.map((ex): [string, string] => [
                `${ex.category}: ${ex.description}${ex.paymentSource === 'cash_drawer' && ex.cashDeducted ? ' [Till]' : ''}`.slice(
                  0,
                  56
                ),
                `-${formatMoney(ex.amountMinor, sym)}`,
              ])
            : [['No expenses recorded during shift', formatMoney(0, sym)] as [string, string]]),
          ['Total Shift Expenses', `-${formatMoney(totalShiftExpensesMinor, sym)}`],
          [
            'Net Shift Sales Less Expenses',
            formatMoney(metrics.netSalesMinor - totalShiftExpensesMinor, sym),
          ],
        ]);

        drawSignatures();
      }

      if (includeSales) {
        if (includeEod) {
          docPdf.addPage();
          y = 44;
        }
        drawHeader('CASHIER SHIFT SALES REPORT');

        drawSection('Sales Performance Overview', [
          ['Completed Receipts', String(metrics.transactionCount)],
          ['Total Units Sold', String(totalUnitsSold)],
          ['Average Receipt Value', formatMoney(avgReceiptMinor, sym)],
          ['Gross Sales', formatMoney(metrics.grossSalesMinor, sym)],
          ['Discounts Granted', `-${formatMoney(metrics.discountMinor, sym)}`],
          [`Tax (${taxLabel})`, formattedTaxDisplay],
          ['Net Shift Sales', formatMoney(metrics.netSalesMinor, sym)],
          [`Processed Refunds (${metrics.refundCount})`, `-${formatMoney(metrics.refundTotalMinor, sym)}`],
          ['Net Collected After Refunds', formatMoney(netCollectedMinor, sym)],
        ]);

        drawSection(
          'Payment Method Breakdown',
          PAYMENT_METHOD_LABELS.filter(
            ({ key }) => metrics.byMethod[key] > 0 || metrics.countByMethod[key] > 0 || key === 'cash'
          ).map(({ key, label }): [string, string] => [
            `${label} (${metrics.countByMethod[key]} receipts)`,
            formatMoney(metrics.byMethod[key], sym),
          ])
        );

        drawSection(
          `Products Sold (${productRows.length} SKUs)`,
          productRows.length > 0
            ? productRows.map((item): [string, string] => [
                `${item.productName} (${item.sku}) × ${item.quantity}`.slice(0, 56),
                formatMoney(item.lineTotalMinor, sym),
              ])
            : [['No sold item lines recorded', formatMoney(0, sym)] as [string, string]]
        );

        drawSection(
          `Receipt Sales Log (${shiftSales.length} receipts)`,
          shiftSales.length > 0
            ? shiftSales.map((s): [string, string] => [
                `${s.transactionNumber || s.saleId} · ${formatSalePaymentSummary(s)}${s.customerName ? ` · ${s.customerName}` : ''}`.slice(
                  0,
                  56
                ),
                formatMoney(s.totalMinor, sym),
              ])
            : [['No sales completed during shift', formatMoney(0, sym)] as [string, string]]
        );

        drawSignatures();
      }

      docPdf.save(`${filePrefix}-${session.sessionId}.pdf`);
      return;
    }

    // Thermal 80mm roll PDF
    const widthMm = 80;
    const centerX = widthMm / 2;
    const leftX = 4;
    const rightX = widthMm - 4;
    const denomCount = session.closingDenominations?.length || 0;
    const eodHeight = includeEod
      ? 185 + drawerMovements.length * 6 + shiftExpenses.length * 6 + denomCount * 4.5
      : 0;
    const salesHeight = includeSales
      ? 145 + productRows.length * 8 + shiftSales.length * 8
      : 0;
    const estimatedHeight = Math.max(220, eodHeight + salesHeight + (includeEod && includeSales ? 24 : 0));
    const docPdf = new jsPDF({ unit: 'mm', format: [widthMm, estimatedHeight] });
    let y = 8;

    const divider = '------------------------------------------';
    const writePair = (label: string, val: string, bold = false) => {
      docPdf.setFont('helvetica', bold ? 'bold' : 'normal');
      docPdf.text(label, leftX, y);
      docPdf.text(val, rightX, y, { align: 'right' });
      y += 3.8;
    };

    const drawThermalHeader = (title: string) => {
      if (isData && safeLogo) {
        try {
          docPdf.addImage(safeLogo, fmt, centerX - 6, y - 4, 12, 12);
          y += 12;
        } catch {
          // Ignore invalid image data
        }
      }
      docPdf.setFont('helvetica', 'bold');
      docPdf.setFontSize(10.5);
      docPdf.text(organization?.businessName || 'SkymaxPOS', centerX, y, { align: 'center' });
      y += 4.2;

      docPdf.setFont('helvetica', 'normal');
      docPdf.setFontSize(8);
      if (branch) {
        docPdf.text(branch.branchName, centerX, y, { align: 'center' });
        y += 3.8;
      }
      docPdf.setFont('helvetica', 'bold');
      docPdf.text(title, centerX, y, { align: 'center' });
      y += 4;

      docPdf.setFont('helvetica', 'normal');
      docPdf.text(divider, centerX, y, { align: 'center' });
      y += 3.8;

      docPdf.text(`Shift: ${session.sessionId}`, leftX, y);
      y += 3.6;
      docPdf.text(`Cashier: ${session.cashierName || session.cashierId}`, leftX, y);
      y += 3.6;
      docPdf.text(`Opened: ${formatDateTime(session.openedAt)}`, leftX, y);
      y += 3.6;
      docPdf.text(`Closed: ${closedLabel}`, leftX, y);
      y += 3.6;
      docPdf.text(`Status: ${session.status.toUpperCase()}`, leftX, y);
      y += 3.8;
      docPdf.text(divider, centerX, y, { align: 'center' });
      y += 4;
    };

    if (includeEod) {
      drawThermalHeader('END-OF-DAY CLOSING REPORT');

      docPdf.setFont('helvetica', 'bold');
      docPdf.text('CASH RECONCILIATION', leftX, y);
      y += 4;
      writePair('Opening Float', formatMoney(session.openingBalanceMinor, sym));
      writePair(
        '+ Cash Sales',
        maskExpectedForOpenBlind ? 'Hidden' : `+${formatMoney(session.cashSalesMinor, sym)}`
      );
      writePair(
        '+ Deposits',
        maskExpectedForOpenBlind ? 'Hidden' : `+${formatMoney(session.cashDepositsMinor, sym)}`
      );
      writePair(
        '- Cash Refunds',
        maskExpectedForOpenBlind ? 'Hidden' : `-${formatMoney(session.cashRefundsMinor, sym)}`
      );
      writePair(
        '- Withdrawals',
        maskExpectedForOpenBlind ? 'Hidden' : `-${formatMoney(session.cashWithdrawalsMinor, sym)}`
      );
      writePair(
        'Expected Cash',
        maskExpectedForOpenBlind
          ? 'Hidden (Blind)'
          : formatMoney(session.expectedClosingBalanceMinor, sym),
        true
      );
      writePair(
        'Actual Counted',
        session.actualClosingBalanceMinor !== undefined
          ? formatMoney(session.actualClosingBalanceMinor, sym)
          : '—',
        true
      );
      writePair(
        maskExpectedForOpenBlind
          ? 'Variance'
          : `Variance (${variance === 0 ? 'Balanced' : variance > 0 ? 'Over' : 'Short'})`,
        maskExpectedForOpenBlind
          ? 'Hidden (Blind)'
          : `${variance > 0 ? '+' : ''}${formatMoney(variance, sym)}`,
        true
      );
      if (session.blindClose || maskExpectedForOpenBlind) {
        writePair('Count Mode', 'Blind Close');
      }

      if (session.closingDenominations && session.closingDenominations.length > 0) {
        docPdf.setFont('helvetica', 'normal');
        docPdf.text(divider, centerX, y, { align: 'center' });
        y += 4;
        docPdf.setFont('helvetica', 'bold');
        docPdf.text('DENOMINATION TALLY', leftX, y);
        y += 4;
        for (const den of session.closingDenominations) {
          writePair(`${den.label} x ${den.count}`, formatMoney(den.totalMinor, sym));
        }
      }

      docPdf.setFont('helvetica', 'normal');
      docPdf.text(divider, centerX, y, { align: 'center' });
      y += 4;

      docPdf.setFont('helvetica', 'bold');
      docPdf.text('SHIFT SALES SUMMARY', leftX, y);
      y += 4;
      writePair('Transactions', String(metrics.transactionCount));
      writePair('Gross Sales', formatMoney(metrics.grossSalesMinor, sym));
      writePair('Discounts', `-${formatMoney(metrics.discountMinor, sym)}`);
      writePair(`Tax (${taxLabel})`, formattedTaxDisplay);
      writePair('Net Sales', formatMoney(metrics.netSalesMinor, sym), true);
      writePair('Cash Tender', formatMoney(metrics.byMethod.cash, sym));
      writePair('Mobile Money', formatMoney(metrics.byMethod.mobile_money, sym));
      writePair('Card', formatMoney(metrics.byMethod.card, sym));
      writePair('Bank Transfer', formatMoney(metrics.byMethod.bank_transfer, sym));
      if (metrics.byMethod.credit > 0) {
        writePair('Credit Account', formatMoney(metrics.byMethod.credit, sym));
      }
      if (metrics.byMethod.store_credit > 0) {
        writePair('Store Credit', formatMoney(metrics.byMethod.store_credit, sym));
      }
      if (metrics.refundCount > 0) {
        writePair(
          `Refunds (${metrics.refundCount})`,
          formatMoney(metrics.refundTotalMinor, sym)
        );
      }

      docPdf.setFont('helvetica', 'normal');
      docPdf.text(divider, centerX, y, { align: 'center' });
      y += 4;
      docPdf.setFont('helvetica', 'bold');
      docPdf.text('SHIFT EXPENSES', leftX, y);
      y += 4;
      if (shiftExpenses.length === 0) {
        writePair('Recorded Expenses', formatMoney(0, sym));
      } else {
        for (const ex of shiftExpenses) {
          writePair(
            `${ex.category}: ${ex.description}`.slice(0, 26),
            `-${formatMoney(ex.amountMinor, sym)}`
          );
        }
      }
      writePair('Total Expenses', `-${formatMoney(totalShiftExpensesMinor, sym)}`, true);
      writePair(
        'Net Sales - Exp.',
        formatMoney(metrics.netSalesMinor - totalShiftExpensesMinor, sym),
        true
      );
      y += 4;
    }

    if (includeSales) {
      if (includeEod) {
        docPdf.setFont('helvetica', 'normal');
        docPdf.text(divider, centerX, y, { align: 'center' });
        y += 6;
      }
      drawThermalHeader('CASHIER SHIFT SALES REPORT');

      docPdf.setFont('helvetica', 'bold');
      docPdf.text('SALES PERFORMANCE', leftX, y);
      y += 4;
      writePair('Completed Receipts', String(metrics.transactionCount));
      writePair('Units Sold', String(totalUnitsSold));
      writePair('Avg Receipt', formatMoney(avgReceiptMinor, sym));
      writePair('Gross Sales', formatMoney(metrics.grossSalesMinor, sym));
      writePair('Discounts', `-${formatMoney(metrics.discountMinor, sym)}`);
      writePair(`Tax (${taxLabel})`, formattedTaxDisplay);
      writePair('Net Sales', formatMoney(metrics.netSalesMinor, sym), true);
      writePair(`Refunds (${metrics.refundCount})`, `-${formatMoney(metrics.refundTotalMinor, sym)}`);
      writePair('Net Collected', formatMoney(netCollectedMinor, sym), true);

      docPdf.setFont('helvetica', 'normal');
      docPdf.text(divider, centerX, y, { align: 'center' });
      y += 4;
      docPdf.setFont('helvetica', 'bold');
      docPdf.text('PAYMENT TENDERS', leftX, y);
      y += 4;
      for (const { key, label } of PAYMENT_METHOD_LABELS) {
        if (metrics.byMethod[key] > 0 || metrics.countByMethod[key] > 0 || key === 'cash') {
          writePair(`${label} (${metrics.countByMethod[key]})`, formatMoney(metrics.byMethod[key], sym));
        }
      }

      docPdf.setFont('helvetica', 'normal');
      docPdf.text(divider, centerX, y, { align: 'center' });
      y += 4;
      docPdf.setFont('helvetica', 'bold');
      docPdf.text(`ITEMS SOLD (${productRows.length})`, leftX, y);
      y += 4;
      if (productRows.length === 0) {
        writePair('No sold items', formatMoney(0, sym));
      } else {
        for (const item of productRows) {
          writePair(`${item.productName}`.slice(0, 26), formatMoney(item.lineTotalMinor, sym), true);
          docPdf.setFont('helvetica', 'normal');
          docPdf.setFontSize(7);
          docPdf.text(`  ${item.sku} · Qty ${item.quantity}`, leftX, y);
          docPdf.setFontSize(8);
          y += 3.6;
        }
      }

      docPdf.setFont('helvetica', 'normal');
      docPdf.text(divider, centerX, y, { align: 'center' });
      y += 4;
      docPdf.setFont('helvetica', 'bold');
      docPdf.text(`RECEIPT LOG (${shiftSales.length})`, leftX, y);
      y += 4;
      if (shiftSales.length === 0) {
        writePair('No receipts', formatMoney(0, sym));
      } else {
        for (const s of shiftSales) {
          writePair(s.transactionNumber || s.saleId, formatMoney(s.totalMinor, sym), true);
          docPdf.setFont('helvetica', 'normal');
          docPdf.setFontSize(7);
          docPdf.text(
            `  ${formatSalePaymentSummary(s)} · ${formatDateTime(s.createdAt)}`.slice(0, 38),
            leftX,
            y
          );
          docPdf.setFontSize(8);
          y += 3.6;
        }
      }
      y += 3;
    }

    docPdf.setFont('helvetica', 'normal');
    docPdf.text('Cashier Sign: _______________________', leftX, y);
    y += 5;
    docPdf.text('Manager Sign: _______________________', leftX, y);

    docPdf.save(`${filePrefix}-${session.sessionId}.pdf`);
  };

  const printPortal = createPortal(
    <div id="ledgerbranch-print-sheet" className="hidden print:block bg-white text-black">
      <style>{`
        @page {
          size: ${paperPreset === 'thermal_80' ? '80mm auto' : 'A4 portrait'};
          margin: ${paperPreset === 'thermal_80' ? '3mm' : '12mm'};
        }
      `}</style>
      {includeEod && (
        <ClosingReportSheet
          session={session}
          organization={organization}
          branch={branch}
          settings={settings}
          metrics={metrics}
          drawerMovements={drawerMovements}
          shiftExpenses={shiftExpenses}
          cashDrawerExpensesMinor={cashDrawerExpensesMinor}
          totalShiftExpensesMinor={totalShiftExpensesMinor}
          paperPreset={paperPreset}
          monochrome={monochrome}
          maskExpectedForOpenBlind={maskExpectedForOpenBlind}
        />
      )}
      {includeSales && (
        <div className={includeEod ? 'break-before-page pt-4' : ''}>
          <ShiftSalesReportSheet
            session={session}
            organization={organization}
            branch={branch}
            settings={settings}
            metrics={metrics}
            shiftSales={shiftSales}
            productRows={productRows}
            totalUnitsSold={totalUnitsSold}
            receiptItemCounts={receiptItemCounts}
            loadingItems={loadingSaleItems}
            paperPreset={paperPreset}
            monochrome={monochrome}
          />
        </div>
      )}
    </div>,
    window.document.body
  );

  const modalTitle =
    reportType === 'sales'
      ? `Shift Sales Report — ${session.cashierName || session.cashierId}`
      : reportType === 'combined'
        ? `EOD & Shift Sales Reports — ${session.cashierName || session.cashierId}`
        : `End-of-Day Closing Report — ${session.cashierName || session.cashierId}`;

  const printBtnLabel =
    reportType === 'sales'
      ? 'Print Sales Report'
      : reportType === 'combined'
        ? 'Print EOD & Sales Reports'
        : 'Print Closing Report';

  return (
    <>
      {printPortal}
      <div
        className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-[#0B1320]/72 p-4"
        onClick={onClose}
      >
        <div
          className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                {reportType === 'sales' ? (
                  <BarChart3 className="w-4 h-4 text-[#0D9488] dark:text-teal-400" />
                ) : (
                  <FileText className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                )}
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white truncate">
                  {modalTitle}
                </h3>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                  View, print, or download End-of-Day reconciliation and shift sales reports
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5"
              aria-label="Close shift report"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body */}
          <div className="grid grid-cols-1 md:grid-cols-5 flex-1 min-h-0 overflow-hidden">
            {/* Options Column */}
            <div className="md:col-span-2 p-5 border-b md:border-b-0 md:border-r border-[#E2E8F0] dark:border-slate-800 space-y-4 overflow-y-auto bg-white/80 dark:bg-[#111C2E]">
              <div>
                <p className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Report Selection
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setReportType('eod')}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left text-xs font-semibold transition-colors cursor-pointer ${
 reportType === 'eod'
 ? 'border-[#2563EB] bg-[#EFF6FF] dark:bg-blue-950/50 text-[#1D4ED8] dark:text-blue-300'
 : 'border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-200 hover:bg-[#F8FAFC] dark:hover:bg-slate-800/70'
 }`}
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <div className="min-w-0">
                      <div>EOD Closing Report</div>
                      <div className="text-[10px] font-normal opacity-80">
                        Drawer float, cash count, variance &amp; expenses
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setReportType('sales')}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left text-xs font-semibold transition-colors cursor-pointer ${
 reportType === 'sales'
 ? 'border-[#0D9488] bg-teal-50 dark:bg-teal-950/50 text-[#0F766E] dark:text-teal-300'
 : 'border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-200 hover:bg-[#F8FAFC] dark:hover:bg-slate-800/70'
 }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                    <div className="min-w-0">
                      <div>Shift Sales Report</div>
                      <div className="text-[10px] font-normal opacity-80">
                        {metrics.transactionCount} receipts · Items sold &amp; tender mix
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setReportType('combined')}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left text-xs font-semibold transition-colors cursor-pointer ${
 reportType === 'combined'
 ? 'border-[#2563EB] bg-[#EFF6FF] dark:bg-blue-950/50 text-[#1D4ED8] dark:text-blue-300'
 : 'border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-200 hover:bg-[#F8FAFC] dark:hover:bg-slate-800/70'
 }`}
                  >
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                    <div className="min-w-0">
                      <div>Both (EOD + Sales Report)</div>
                      <div className="text-[10px] font-normal opacity-80">
                        Full post-close packet in one print/PDF
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="eod-paper-preset"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Paper Size
                </label>
                <select
                  id="eod-paper-preset"
                  value={paperPreset}
                  onChange={(e) => setPaperPreset(e.target.value as ClosingReportPaperPreset)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="thermal_80">Thermal 80mm Roll</option>
                  <option value="a4_portrait">A4 Sheet (Portrait)</option>
                </select>
              </div>

              <label className="flex items-center gap-2 px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none hover:bg-[#F8FAFC]/60 dark:hover:bg-slate-800/60 transition-colors">
                <input
                  type="checkbox"
                  checked={monochrome}
                  onChange={(e) => setMonochrome(e.target.checked)}
                  className="rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
                />
                <span>Monochrome / B&amp;W Mode</span>
              </label>

              {maskExpectedForOpenBlind && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/35 p-3 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                  <EyeOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>
                    Blind Close Mode is active for this open shift. Expected cash balance and live variance remain hidden until closing count submission.
                  </span>
                </div>
              )}

              {(loadingMovements || loadingSaleItems) && (
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {loadingMovements
                    ? 'Loading drawer cash movements...'
                    : 'Loading itemized shift sales...'}
                </p>
              )}

              {(printBlocked || isEmbeddedIframe) && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 p-3 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                      <p className="font-semibold">
                        {printBlocked
                          ? 'Preview frame blocked browser print dialog'
                          : 'Running inside an embedded preview'}
                      </p>
                      <p className="mt-0.5 text-amber-800 dark:text-amber-300/90">
                        You can download the PDF directly here, or open the app in a full browser tab to print directly to hardware printers.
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

            {/* Live Preview */}
            <div className="md:col-span-3 bg-[#F8FAFC] dark:bg-[#0B1320] p-4 overflow-y-auto flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 mb-2">
                <span className="font-medium">
                  Preview ({paperPreset === 'thermal_80' ? '80mm Thermal' : 'A4 Portrait'})
                </span>
                <span className="font-mono">{session.sessionId}</span>
              </div>
              <div className="flex-1 overflow-auto rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white shadow-sm">
                {includeEod && (
                  <ClosingReportSheet
                    session={session}
                    organization={organization}
                    branch={branch}
                    settings={settings}
                    metrics={metrics}
                    drawerMovements={drawerMovements}
                    shiftExpenses={shiftExpenses}
                    cashDrawerExpensesMinor={cashDrawerExpensesMinor}
                    totalShiftExpensesMinor={totalShiftExpensesMinor}
                    paperPreset={paperPreset}
                    monochrome={monochrome}
                    maskExpectedForOpenBlind={maskExpectedForOpenBlind}
                  />
                )}
                {includeSales && (
                  <div
                    className={
                      includeEod ? 'border-t-4 border-dashed border-slate-300 mt-2 pt-2' : ''
                    }
                  >
                    <ShiftSalesReportSheet
                      session={session}
                      organization={organization}
                      branch={branch}
                      settings={settings}
                      metrics={metrics}
                      shiftSales={shiftSales}
                      productRows={productRows}
                      totalUnitsSold={totalUnitsSold}
                      receiptItemCounts={receiptItemCounts}
                      loadingItems={loadingSaleItems}
                      paperPreset={paperPreset}
                      monochrome={monochrome}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs"
            >
              Close
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadPdf}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-2 text-xs"
              >
                <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                Download PDF
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white shadow-sm transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                {printBtnLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
