import React, { useEffect } from 'react';
import { Banknote, CheckCircle2, CreditCard, Plus, ShieldCheck, X } from 'lucide-react';
import { formatMoney, fromMinorUnits, toMinorUnits } from '../../lib/money';
import type { Customer, SinglePaymentMethod } from '../../types/pos';

export interface SplitPaymentLine {
  method: SinglePaymentMethod;
  amountStr: string;
  reference: string;
}

export interface PosPinModalContext {
  reason: 'discount' | 'credit' | 'wholesale' | 'credit_sale';
  title: string;
  subtitle: string;
}

export interface PosPaymentModalProps {
  open: boolean;
  onClose: () => void;
  currencySymbol: string;
  netPayableDueMinor: number;
  orderTotalMinor: number;
  loyaltyDiscountMinor: number;
  appliedStoreCreditMinor: number;
  quickCashSuggestionsMinor: number[];
  onApplyQuickTender: (amountMinor: number) => void;
  supportedMethods: SinglePaymentMethod[];
  splitPayments: SplitPaymentLine[];
  setSplitPayments: React.Dispatch<React.SetStateAction<SplitPaymentLine[]>>;
  activeSplitIdx: number;
  setActiveSplitIdx: React.Dispatch<React.SetStateAction<number>>;
  remainingDueMinor: number;
  totalTenderedMinor: number;
  selectedCustomer: Customer | null;
  loyaltyCreditPlanEnabled: boolean;
  canCreditSaleRole: boolean;
  creditOverrideGranted: boolean;
  allowCreditSale: boolean;
  setAllowCreditSale: React.Dispatch<React.SetStateAction<boolean>>;
  creditShortfallMinor: number;
  customerCreditLimitMinor: number;
  customerPrevCreditBalanceMinor: number;
  needsCreditOverride: boolean;
  canBypassLimitsDirectly: boolean;
  onRequestPin: (ctx: PosPinModalContext) => void;
  onApproveDirectCreditOverride: () => void;
  processingSale: boolean;
  onConfirmSale: () => void;
}

export function PosPaymentModal({
  open,
  onClose,
  currencySymbol: sym,
  netPayableDueMinor,
  orderTotalMinor,
  loyaltyDiscountMinor,
  appliedStoreCreditMinor,
  quickCashSuggestionsMinor,
  onApplyQuickTender,
  supportedMethods,
  splitPayments,
  setSplitPayments,
  activeSplitIdx,
  setActiveSplitIdx,
  remainingDueMinor,
  totalTenderedMinor,
  selectedCustomer,
  loyaltyCreditPlanEnabled,
  canCreditSaleRole,
  creditOverrideGranted,
  allowCreditSale,
  setAllowCreditSale,
  creditShortfallMinor,
  customerCreditLimitMinor,
  customerPrevCreditBalanceMinor,
  needsCreditOverride,
  canBypassLimitsDirectly,
  onRequestPin,
  onApproveDirectCreditOverride,
  processingSale,
  onConfirmSale,
}: PosPaymentModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !processingSale) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose, processingSale]);

  if (!open) return null;

  const changeDueMinor = Math.max(0, totalTenderedMinor - netPayableDueMinor);
  const activeAmountMinor = toMinorUnits(splitPayments[activeSplitIdx]?.amountStr || '0');
  const isPaidInFull = remainingDueMinor <= 0;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#0B1320]/70 p-4"
      onClick={() => !processingSale && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-payment-modal-title"
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 shadow-[0_24px_64px_-20px_rgba(15,23,42,0.45)] overflow-hidden flex flex-col max-h-[92vh] my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Signature POS Navy Header */}
        <div className="shrink-0 px-5 py-3.5 bg-gradient-to-r from-[#0F1F38] to-[#1E3352] text-white flex items-center justify-between gap-3 border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#2563EB] shadow-sm shadow-blue-900/40 text-white flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3
                id="pos-payment-modal-title"
                className="text-[14.5px] font-bold tracking-tight text-white truncate"
              >
                Collect Payment
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {selectedCustomer ? selectedCustomer.fullName : 'Walk-in Customer'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={processingSale}
            onClick={onClose}
            aria-label="Close payment dialog"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-45"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="pos-scroll flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {/* Amount Due Hero */}
          <div className="p-4 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-800 space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-[#64748B] dark:text-slate-400">
                Amount Due
              </span>
              <span className="text-[28px] leading-none font-extrabold tracking-tight tabular-nums text-[#0F172A] dark:text-white">
                {formatMoney(netPayableDueMinor, sym)}
              </span>
            </div>
            {(loyaltyDiscountMinor > 0 || appliedStoreCreditMinor > 0) && (
              <p className="text-[11px] tabular-nums text-[#64748B] dark:text-slate-400 pt-1 border-t border-[#E2E8F0] dark:border-slate-800">
                Order Total {formatMoney(orderTotalMinor, sym)}
                {loyaltyDiscountMinor > 0
                  ? ` · Loyalty -${formatMoney(loyaltyDiscountMinor, sym)}`
                  : ''}
                {appliedStoreCreditMinor > 0
                  ? ` · Store Credit -${formatMoney(appliedStoreCreditMinor, sym)}`
                  : ''}
              </p>
            )}
          </div>

          {/* Quick Cash Tender */}
          {quickCashSuggestionsMinor.length > 0 && (
            <div className="space-y-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#64748B] dark:text-slate-400">
                <Banknote className="w-3.5 h-3.5 text-[#15803D] dark:text-emerald-400" />
                Quick Tender
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {quickCashSuggestionsMinor.slice(0, 4).map((amtMinor, idx) => {
                  const isActive = activeAmountMinor === amtMinor;
                  return (
                    <button
                      key={amtMinor}
                      type="button"
                      onClick={() => onApplyQuickTender(amtMinor)}
                      className={`py-2 px-2 rounded-lg border text-xs tabular-nums font-semibold whitespace-nowrap transition-colors active:scale-[0.98] ${
                        isActive
                          ? 'border-[#2563EB] bg-[#EFF6FF] dark:bg-blue-950/60 text-[#1D4ED8] dark:text-blue-200 ring-1 ring-[#BFDBFE] dark:ring-blue-800'
                          : 'border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800/70 text-[#0F172A] dark:text-slate-100'
                      }`}
                    >
                      {idx === 0 ? `Exact ${formatMoney(amtMinor, sym)}` : formatMoney(amtMinor, sym)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Payment Split Rows */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#64748B] dark:text-slate-400">
                Payment {splitPayments.length > 1 ? `Methods (${splitPayments.length})` : 'Method'}
              </span>
              <div className="flex items-center gap-3">
                {remainingDueMinor > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const currentRowMinor = Math.max(
                        0,
                        toMinorUnits(splitPayments[activeSplitIdx]?.amountStr || '0')
                      );
                      onApplyQuickTender(currentRowMinor + remainingDueMinor);
                    }}
                    className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline tabular-nums"
                  >
                    Fill remaining ({formatMoney(remainingDueMinor, sym)})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSplitPayments((prev) => [
                      {
                        method: supportedMethods.find((m) => m !== 'cash') || 'mobile_money',
                        amountStr:
                          remainingDueMinor > 0
                            ? fromMinorUnits(remainingDueMinor).toFixed(2)
                            : '0',
                        reference: '',
                      },
                      ...prev,
                    ]);
                    setActiveSplitIdx(0);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                >
                  <Plus className="w-3 h-3" />
                  Split payment
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {splitPayments.map((sp, idx) => {
                const isRowActive = splitPayments.length > 1 && activeSplitIdx === idx;
                return (
                  <div
                    key={idx}
                    className={`p-2 rounded-xl border transition-colors ${
                      isRowActive
                        ? 'bg-[#EFF6FF]/45 dark:bg-blue-950/20 border-[#BFDBFE] dark:border-blue-800/80'
                        : 'bg-[#F8FAFC] dark:bg-slate-900/45 border-[#E2E8F0] dark:border-slate-800'
                    }`}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <select
                        aria-label={`Payment method ${idx + 1}`}
                        value={sp.method}
                        onChange={(e) => {
                          const val = e.target.value as SinglePaymentMethod;
                          setActiveSplitIdx(idx);
                          setSplitPayments((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, method: val } : row))
                          );
                        }}
                        className="sm:col-span-4 w-full h-9 px-2.5 text-xs font-semibold border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                      >
                        {supportedMethods.map((m) => (
                          <option key={m} value={m}>
                            {m.replace('_', ' ').toUpperCase()}
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-12 sm:contents gap-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          aria-label={`Payment amount ${idx + 1}`}
                          value={sp.amountStr}
                          onFocus={() => setActiveSplitIdx(idx)}
                          onChange={(e) =>
                            setSplitPayments((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, amountStr: e.target.value } : row
                              )
                            )
                          }
                          placeholder="0.00"
                          className="col-span-6 sm:col-span-4 h-9 px-2.5 text-xs font-mono font-bold text-right bg-white dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                        />
                        <input
                          type="text"
                          aria-label={`Payment reference ${idx + 1}`}
                          value={sp.reference}
                          onFocus={() => setActiveSplitIdx(idx)}
                          onChange={(e) =>
                            setSplitPayments((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, reference: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Ref / Txn #"
                          className={`${
                            splitPayments.length > 1 ? 'col-span-5 sm:col-span-3' : 'col-span-6 sm:col-span-4'
                          } h-9 px-2.5 text-xs bg-white dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]`}
                        />
                        {splitPayments.length > 1 && (
                          <button
                            type="button"
                            aria-label="Remove payment split"
                            onClick={() => {
                              setSplitPayments((prev) => prev.filter((_, i) => i !== idx));
                              setActiveSplitIdx(0);
                            }}
                            className="col-span-1 h-9 rounded-lg text-[#64748B] hover:text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center justify-center transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {splitPayments.some((p) => p.method !== 'cash') && (
            <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50/75 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/60 rounded-lg px-3 py-2">
              Confirm non-cash payment manually on your terminal before completing.
            </p>
          )}

          {/* Customer Credit Sale Option */}
          {selectedCustomer && loyaltyCreditPlanEnabled && (
            <div className="p-3 rounded-xl border border-[#DCE4F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] space-y-2">
              <label className="flex items-center justify-between gap-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 cursor-pointer">
                <span>
                  Put remaining balance on customer credit
                  {!canCreditSaleRole && !creditOverrideGranted && (
                    <span className="ml-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                      (Supervisor PIN)
                    </span>
                  )}
                </span>
                <input
                  type="checkbox"
                  checked={allowCreditSale}
                  onChange={(e) => setAllowCreditSale(e.target.checked)}
                  className="w-4 h-4 rounded border-[#DCE4F0] dark:border-slate-600 accent-[#2563EB]"
                />
              </label>
              {allowCreditSale && (
                <div className="text-[11px] tabular-nums text-[#64748B] dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0] dark:border-slate-800">
                  <span>
                    New Credit:{' '}
                    <strong className="text-[#0F172A] dark:text-slate-100">
                      {formatMoney(creditShortfallMinor, sym)}
                    </strong>
                  </span>
                  <span>
                    Limit {formatMoney(customerCreditLimitMinor, sym)} · Owing{' '}
                    {formatMoney(customerPrevCreditBalanceMinor, sym)}
                  </span>
                </div>
              )}
              {allowCreditSale &&
                remainingDueMinor > 0 &&
                !canCreditSaleRole &&
                !creditOverrideGranted && (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      Requires Customer Credit permission or Supervisor PIN.
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onRequestPin({
                          reason: 'credit_sale',
                          title: 'Credit Sale Authorization',
                          subtitle: `Authorize selling ${formatMoney(remainingDueMinor, sym)} on credit to ${selectedCustomer.fullName}.`,
                        })
                      }
                      className="px-2.5 py-1 rounded-md bg-[#F59E0B] text-white font-semibold hover:bg-amber-600 whitespace-nowrap transition-colors"
                    >
                      Enter PIN
                    </button>
                  </div>
                )}
              {needsCreditOverride && (canCreditSaleRole || creditOverrideGranted) && (
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    Credit limit exceeded.{' '}
                    {canBypassLimitsDirectly
                      ? 'Supervisor approval required.'
                      : 'Supervisor PIN required.'}
                  </span>
                  {canBypassLimitsDirectly ? (
                    <button
                      type="button"
                      onClick={onApproveDirectCreditOverride}
                      className="px-2.5 py-1 rounded-md bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] whitespace-nowrap transition-colors"
                    >
                      Approve Above Limit
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        onRequestPin({
                          reason: 'credit',
                          title: 'Credit Limit Override',
                          subtitle: `Authorize ${formatMoney(creditShortfallMinor, sym)} credit above customer limit of ${formatMoney(customerCreditLimitMinor, sym)}.`,
                        })
                      }
                      className="px-2.5 py-1 rounded-md bg-[#F59E0B] text-white font-semibold hover:bg-amber-600 whitespace-nowrap transition-colors"
                    >
                      Enter PIN
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Live Settlement Status Bar */}
          <div
            className={`px-4 py-3 rounded-xl border flex items-center justify-between gap-2 ${
              remainingDueMinor > 0
                ? allowCreditSale
                  ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200'
                  : 'bg-red-50/80 dark:bg-red-950/30 border-red-200 dark:border-red-900/60 text-[#DC2626] dark:text-red-300'
                : 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60 text-[#15803D] dark:text-emerald-300'
            }`}
          >
            <span className="text-xs font-semibold">
              {remainingDueMinor > 0
                ? allowCreditSale
                  ? 'Credit Balance to Record'
                  : 'Remaining Balance Due'
                : changeDueMinor > 0
                  ? 'Change Due to Customer'
                  : 'Paid in Full'}
            </span>
            <span className="text-lg font-extrabold tabular-nums">
              {remainingDueMinor > 0
                ? formatMoney(remainingDueMinor, sym)
                : isPaidInFull
                  ? formatMoney(changeDueMinor, sym)
                  : formatMoney(0, sym)}
            </span>
          </div>
        </div>

        {/* Sticky Action Footer */}
        <div className="shrink-0 px-5 py-3.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0E1729] flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={processingSale}
            onClick={onClose}
            className="h-10 px-4 rounded-xl border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              processingSale ||
              (!allowCreditSale && totalTenderedMinor < netPayableDueMinor) ||
              (needsCreditOverride && !canBypassLimitsDirectly)
            }
            onClick={onConfirmSale}
            className="h-10 inline-flex items-center gap-2 px-5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] active:scale-[0.985] text-white text-xs font-bold shadow-[0_6px_16px_-6px_rgba(37,99,235,0.6)] disabled:opacity-45 disabled:shadow-none disabled:cursor-not-allowed transition-[transform,box-shadow,background-color]"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{processingSale ? 'Completing Sale...' : 'Confirm & Print Receipt'}</span>
            {!processingSale && (
              <kbd className="hidden sm:inline px-1.5 py-0.5 rounded bg-white/15 border border-white/25 text-[10px] font-mono leading-none">
                Ctrl+↵
              </kbd>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
