import React, { useEffect } from 'react';
import { CheckCircle2, X } from 'lucide-react';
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

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#0B1320]/70 backdrop-blur-xs p-4"
      onClick={() => !processingSale && onClose()}
    >
      <div
        className="api-glass-card rounded-xl max-w-lg w-full p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <h3 className="text-base font-bold text-[#172033] dark:text-white">
            Payment Confirmation
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#64748B] dark:text-slate-300">
              Payable Amount Due
            </span>
            <span className="text-xl font-bold font-mono tabular-nums text-[#172033] dark:text-white">
              {formatMoney(netPayableDueMinor, sym)}
            </span>
          </div>
          {(loyaltyDiscountMinor > 0 || appliedStoreCreditMinor > 0) && (
            <p className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-slate-400">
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

        {quickCashSuggestionsMinor.length > 0 && (
          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-[#64748B] dark:text-slate-400">
              Quick Cash Tender (fills active payment row)
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {quickCashSuggestionsMinor.map((amtMinor, idx) => (
                <button
                  key={amtMinor}
                  type="button"
                  onClick={() => onApplyQuickTender(amtMinor)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100 whitespace-nowrap transition-colors"
                >
                  {idx === 0
                    ? `Exact (${formatMoney(amtMinor, sym)})`
                    : formatMoney(amtMinor, sym)}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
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
              className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
            >
              + Add Split Payment Method
            </button>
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
                className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline"
              >
                Fill remaining ({formatMoney(remainingDueMinor, sym)})
              </button>
            )}
          </div>

          {splitPayments.map((sp, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2 sm:p-0 rounded-lg bg-[#F8FAFC] sm:bg-transparent dark:bg-slate-900/50 sm:dark:bg-transparent border border-[#E2E8F0] sm:border-0 dark:border-slate-800"
            >
              <select
                value={sp.method}
                onChange={(e) => {
                  const val = e.target.value as SinglePaymentMethod;
                  setActiveSplitIdx(idx);
                  setSplitPayments((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, method: val } : row))
                  );
                }}
                className="sm:col-span-4 w-full px-2.5 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                  value={sp.amountStr}
                  onFocus={() => setActiveSplitIdx(idx)}
                  onChange={(e) =>
                    setSplitPayments((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, amountStr: e.target.value } : row
                      )
                    )
                  }
                  placeholder="Amount"
                  className="col-span-6 sm:col-span-4 px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB]"
                />
                <input
                  type="text"
                  value={sp.reference}
                  onFocus={() => setActiveSplitIdx(idx)}
                  onChange={(e) =>
                    setSplitPayments((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, reference: e.target.value } : row
                      )
                    )
                  }
                  placeholder="Ref / Txn ID"
                  className={`${splitPayments.length > 1 ? 'col-span-5' : 'col-span-6'} sm:col-span-3 px-2.5 py-2 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB]`}
                />
                {splitPayments.length > 1 && (
                  <button
                    type="button"
                    aria-label="Remove payment split"
                    onClick={() => {
                      setSplitPayments((prev) => prev.filter((_, i) => i !== idx));
                      setActiveSplitIdx(0);
                    }}
                    className="col-span-1 text-[#64748B] hover:text-[#DC2626] flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {splitPayments.some((p) => p.method !== 'cash') && (
          <p className="text-[11px] text-amber-700/90 dark:text-amber-300/90 flex items-center gap-1.5 px-1">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
            <span>Confirm non-cash payment manually on your terminal before completing.</span>
          </p>
        )}

        {selectedCustomer && loyaltyCreditPlanEnabled && (
          <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] space-y-2">
            <label className="flex items-center justify-between gap-2 text-xs font-medium text-[#172033] dark:text-slate-200 cursor-pointer">
              <span>
                Allow Customer Credit / Pay Later for remaining balance
                {!canCreditSaleRole && !creditOverrideGranted && (
                  <span className="ml-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                    (Requires Supervisor PIN)
                  </span>
                )}
              </span>
              <input
                type="checkbox"
                checked={allowCreditSale}
                onChange={(e) => setAllowCreditSale(e.target.checked)}
                className="rounded border-[#E2E8F0] dark:border-slate-600 accent-[#2563EB]"
              />
            </label>
            {allowCreditSale && (
              <div className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
                <span>
                  New Credit: <strong>{formatMoney(creditShortfallMinor, sym)}</strong>
                </span>
                <span>
                  Limit: {formatMoney(customerCreditLimitMinor, sym)} (Current Debt:{' '}
                  {formatMoney(customerPrevCreditBalanceMinor, sym)})
                </span>
              </div>
            )}
            {allowCreditSale &&
              remainingDueMinor > 0 &&
              !canCreditSaleRole &&
              !creditOverrideGranted && (
                <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200">
                  <span>Credit sales require Customer Credit permission or Supervisor PIN.</span>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestPin({
                        reason: 'credit_sale',
                        title: 'Credit Sale Authorization',
                        subtitle: `Authorize selling ${formatMoney(remainingDueMinor, sym)} on credit to ${selectedCustomer.fullName}.`,
                      })
                    }
                    className="px-2.5 py-1 rounded bg-[#F59E0B] text-white font-semibold hover:bg-amber-600 whitespace-nowrap"
                  >
                    Enter PIN
                  </button>
                </div>
              )}
            {needsCreditOverride && (canCreditSaleRole || creditOverrideGranted) && (
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200">
                <span>
                  Credit limit exceeded.{' '}
                  {canBypassLimitsDirectly
                    ? 'Supervisor approval required.'
                    : 'Supervisor PIN override required.'}
                </span>
                {canBypassLimitsDirectly ? (
                  <button
                    type="button"
                    onClick={onApproveDirectCreditOverride}
                    className="px-2.5 py-1 rounded bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] whitespace-nowrap"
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
                    className="px-2.5 py-1 rounded bg-[#F59E0B] text-white font-semibold hover:bg-amber-600 whitespace-nowrap"
                  >
                    Enter PIN
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <div className="space-y-1.5 text-xs pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
          {remainingDueMinor > 0 && (
            <div className="flex items-center justify-between text-[#DC2626] dark:text-red-400 font-medium">
              <span>
                {allowCreditSale ? 'Credit Balance to Record:' : 'Remaining Balance Due:'}
              </span>
              <span className="font-mono font-bold tabular-nums">
                {formatMoney(remainingDueMinor, sym)}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-[#64748B] dark:text-slate-400">Change Due to Customer:</span>
            <span className="font-mono font-bold text-[#172033] dark:text-slate-100 tabular-nums">
              {formatMoney(Math.max(0, totalTenderedMinor - netPayableDueMinor), sym)}
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="api-pill-btn px-4 py-2 text-xs font-semibold"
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
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50 transition-colors shadow-xs"
          >
            <CheckCircle2 className="w-4 h-4" />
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
