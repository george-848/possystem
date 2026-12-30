import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Clock,
  EyeOff,
  KeyRound,
  Layers,
  PauseCircle,
  Printer,
  Receipt,
  Search,
  ShieldCheck,
  Trash2,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { formatDateTime, formatMoney } from '../lib/money';
import { formatSalePaymentSummary } from '../lib/paymentBreakdown';
import { verifySupervisorPin } from '../lib/pinHash';
import type { CashSession, Sale } from '../types/pos';

import {
  type HeldOrderLine,
  type HeldOrderRecord,
  getHeldOrdersStorageKey,
  loadHeldOrders,
  saveHeldOrders,
} from '../lib/heldOrders';
export {
  type HeldOrderLine,
  type HeldOrderRecord,
  getHeldOrdersStorageKey,
  loadHeldOrders,
  saveHeldOrders,
};

export function HoldOrderModal({
  open,
  onClose,
  onConfirm,
  itemCount,
  totalMinor,
  currencySymbol,
  defaultLabel,
  defaultNote,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (label: string, note: string) => void;
  itemCount: number;
  totalMinor: number;
  currencySymbol: string;
  defaultLabel: string;
  defaultNote: string;
}) {
  const [label, setLabel] = useState(defaultLabel);
  const [note, setNote] = useState(defaultNote);

  React.useEffect(() => {
    if (open) {
      setLabel(defaultLabel);
      setNote(defaultNote);
    }
  }, [open, defaultLabel, defaultNote]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm(label.trim() || defaultLabel, note.trim());
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/70 p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto my-auto"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-7 h-7 text-amber-700 dark:text-amber-400">
              <PauseCircle className="w-3.5 h-3.5" />
            </span>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Hold / Park Current Order
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800"
            aria-label="Close hold modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700/80 flex items-center justify-between text-xs">
          <span className="text-slate-700 dark:text-slate-300 font-medium">
            {itemCount} {itemCount === 1 ? 'item' : 'items'} in cart
          </span>
          <span className="font-bold tabular-nums text-[#2563EB] dark:text-blue-400">
            {formatMoney(totalMinor, currencySymbol)}
          </span>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Hold Reference Label
            </label>
            <input
              type="text"
              autoFocus
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Counter 2, Blue Bag, Ama stepping out"
              maxLength={60}
              className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Order Note (optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Gift wrap, waiting for transfer, etc."
              maxLength={120}
              className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#d97706] hover:bg-[#b45309] text-white rounded-xl whitespace-nowrap shadow-xs transition-colors"
          >
            <PauseCircle className="w-3.5 h-3.5" />
            Park Order
          </button>
        </div>
      </form>
    </div>
  );
}

export function HeldOrdersModal({
  open,
  onClose,
  heldOrders,
  hasActiveCart,
  currencySymbol,
  onResume,
  onDiscard,
  onClearAll,
}: {
  open: boolean;
  onClose: () => void;
  heldOrders: HeldOrderRecord[];
  hasActiveCart: boolean;
  currencySymbol: string;
  onResume: (order: HeldOrderRecord, mode: 'replace' | 'merge') => void;
  onDiscard: (holdId: string) => void;
  onClearAll: () => void;
}) {
  const [queryText, setQueryText] = useState('');

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return heldOrders;
    return heldOrders.filter(
      (o) =>
        o.referenceLabel.toLowerCase().includes(q) ||
        (o.customerName && o.customerName.toLowerCase().includes(q)) ||
        (o.orderNote && o.orderNote.toLowerCase().includes(q)) ||
        o.items.some((i) => i.productName.toLowerCase().includes(q))
    );
  }, [heldOrders, queryText]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/70 p-4">
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] my-auto flex flex-col shadow-2xl overflow-hidden">
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-5 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-7 h-7 text-amber-600 dark:text-amber-400">
              <PauseCircle className="w-3.5 h-3.5" />
            </span>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Held / Parked Orders ({heldOrders.length})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {heldOrders.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
              >
                Clear All
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800"
              aria-label="Close held orders"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {heldOrders.length > 0 && (
          <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Search held orders by label, customer, or item..."
                className="w-full pl-9 pr-3.5 py-2 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>
        )}

        <div className="p-5 overflow-y-auto space-y-3 flex-1">
          {filtered.map((order) => (
            <div
              key={order.holdId}
              className="border border-[#E2E8F0] dark:border-slate-700/80 bg-[#F8FAFC] dark:bg-[#0B1320] rounded-2xl p-4 space-y-3 hover:border-[#2563EB]/60 transition-colors"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[#0F172A] dark:text-slate-100">
                      {order.referenceLabel}
                    </span>
                    <span className="text-[11px] font-mono text-amber-800 dark:text-amber-400 font-semibold">
                      · {order.itemCount} {order.itemCount === 1 ? 'item' : 'items'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#0D9488] dark:text-cyan-400" />
                      {formatDateTime(order.createdAt)}
                    </span>
                    {order.customerName && (
                      <span className="inline-flex items-center gap-1 text-slate-800 dark:text-slate-100 font-semibold">
                        <User className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />
                        {order.customerName}
                      </span>
                    )}
                    <span>Cashier: {order.cashierName}</span>
                  </div>
                  {order.orderNote && (
                    <p className="text-xs text-slate-700 dark:text-slate-200 mt-1.5 bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700 rounded-lg px-2.5 py-1">
                      Note: {order.orderNote}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">Est. Total</p>
                  <p className="text-base font-bold tabular-nums text-[#16A34A] dark:text-emerald-400">
                    {formatMoney(order.totalMinor, currencySymbol)}
                  </p>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-800/80 rounded-xl p-2.5 text-xs text-slate-700 dark:text-slate-200 space-y-1 border border-[#E2E8F0] dark:border-slate-700/70">
                {order.items.slice(0, 4).map((item, idx) => (
                  <div key={`${item.productId}_${item.unitCode || idx}`} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      <span className="font-mono font-semibold text-[#0F172A] dark:text-slate-100">
                        {item.quantity} {item.unitCode || ''} ×
                      </span>{' '}
                      {item.productName}
                    </span>
                    <span className="tabular-nums text-slate-800 dark:text-slate-100 shrink-0 font-semibold">
                      {formatMoney(Math.round(item.unitPriceMinor * item.quantity), currencySymbol)}
                    </span>
                  </div>
                ))}
                {order.items.length > 4 && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    +{order.items.length - 4} more line item(s)
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onDiscard(order.holdId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-100/70 dark:hover:bg-rose-950/50 rounded-lg whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Discard
                </button>
                <div className="flex items-center gap-2">
                  {hasActiveCart && (
                    <button
                      type="button"
                      onClick={() => onResume(order, 'merge')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap"
                    >
                      <Layers className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                      Merge Into Cart
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onResume(order, 'replace')}
                    className="px-4 py-1.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl whitespace-nowrap shadow-xs transition-colors"
                  >
                    {hasActiveCart ? 'Replace Cart & Resume' : 'Resume Order'}
                  </button>
                </div>
              </div>
            </div>
          ))}

          {filtered.length === 0 && (
            <div className="py-10 text-center text-xs font-medium text-slate-600 dark:text-slate-300">
              {heldOrders.length === 0
                ? 'No orders are currently held at this branch.'
                : 'No held orders match your search.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function RecentReceiptsModal({
  open,
  onClose,
  sales,
  currencySymbol,
  loadingSaleId,
  onSelectSale,
}: {
  open: boolean;
  onClose: () => void;
  sales: Sale[];
  currencySymbol: string;
  loadingSaleId: string | null;
  onSelectSale: (sale: Sale) => void;
}) {
  const [searchText, setSearchText] = useState('');

  const filteredSales = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = sales.slice(0, 60);
    if (!q) return list;
    return list.filter(
      (s) =>
        s.transactionNumber.toLowerCase().includes(q) ||
        (s.customerName && s.customerName.toLowerCase().includes(q)) ||
        (s.cashierName && s.cashierName.toLowerCase().includes(q))
    );
  }, [sales, searchText]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/70 p-4">
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] my-auto flex flex-col shadow-2xl overflow-hidden">
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-5 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-7 h-7 text-[#2563EB] dark:text-blue-400">
              <Receipt className="w-3.5 h-3.5" />
            </span>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Recent Branch Receipts ({sales.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800"
            aria-label="Close recent receipts"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search receipt #, customer, or cashier..."
              className="w-full pl-9 pr-3.5 py-2 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
            />
          </div>
        </div>

        <div className="overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800 flex-1">
          {filteredSales.map((s) => (
            <div
              key={s.saleId}
              className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50 transition-colors"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#0F172A] dark:text-white">
                    {s.transactionNumber}
                  </span>
                  <span
                    className={`text-[11px] font-semibold capitalize ${
                      s.saleStatus === 'completed'
                        ? 'text-[#16A34A] dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    · {s.saleStatus.replace('_', ' ')}
                  </span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-300">
                    · {formatSalePaymentSummary(s)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  {formatDateTime(s.createdAt)} · {s.customerName || 'Walk-in'} · Cashier:{' '}
                  {s.cashierName || 'Staff'} · {s.itemCount} item(s)
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-white">
                  {formatMoney(s.totalMinor, currencySymbol)}
                </span>
                <button
                  type="button"
                  disabled={loadingSaleId === s.saleId}
                  onClick={() => onSelectSale(s)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                  {loadingSaleId === s.saleId ? 'Loading...' : 'Reprint'}
                </button>
              </div>
            </div>
          ))}

          {filteredSales.length === 0 && (
            <div className="py-10 text-center text-xs font-medium text-slate-600 dark:text-slate-300">
              No recent receipts match your search for this branch.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ShiftDrawerModal({
  open,
  onClose,
  session,
  branchName,
  currencySymbol,
  blindCloseEnabled = false,
}: {
  open: boolean;
  onClose: () => void;
  session: CashSession | null;
  branchName: string;
  currencySymbol: string;
  blindCloseEnabled?: boolean;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/70 p-4">
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto my-auto">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-7 h-7 text-amber-700 dark:text-amber-400">
              <Wallet className="w-3.5 h-3.5" />
            </span>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Shift Cash Drawer
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800"
            aria-label="Close shift drawer modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {session ? (
          <div className="space-y-3 text-xs">
            {blindCloseEnabled ? (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-start gap-2.5">
                <EyeOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-amber-900 dark:text-amber-200 font-bold">
                    Blind Close Mode Active
                  </p>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300/90 mt-0.5 leading-relaxed">
                    Expected drawer balance and live cash totals are hidden across all counters until you submit your closing count.
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#BFDBFE] dark:border-blue-800/60 flex items-center justify-between">
                <span className="text-[#1D4ED8] dark:text-blue-200 font-bold">
                  Expected Drawer Balance
                </span>
                <span className="text-lg font-extrabold tabular-nums text-[#1D4ED8] dark:text-blue-200">
                  {formatMoney(session.expectedClosingBalanceMinor, currencySymbol)}
                </span>
              </div>
            )}

            <div className="border border-[#E2E8F0] dark:border-slate-700/80 bg-[#F8FAFC] dark:bg-[#0B1320] rounded-xl divide-y divide-[#E2E8F0] dark:divide-slate-800">
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-slate-600 dark:text-slate-300 font-medium">Opened At</span>
                <span className="text-[#0F172A] dark:text-white font-semibold">
                  {formatDateTime(session.openedAt)}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-slate-600 dark:text-slate-300 font-medium">Opening Float</span>
                <span className="tabular-nums text-[#0F172A] dark:text-white font-semibold">
                  {formatMoney(session.openingBalanceMinor, currencySymbol)}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-slate-600 dark:text-slate-300 font-medium">Cash Sales</span>
                {blindCloseEnabled ? (
                  <span className="text-amber-700 dark:text-amber-300 font-semibold">Hidden (Blind)</span>
                ) : (
                  <span className="tabular-nums text-[#16A34A] dark:text-emerald-400 font-bold">
                    +{formatMoney(session.cashSalesMinor, currencySymbol)}
                  </span>
                )}
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-slate-600 dark:text-slate-300 font-medium">Cash Refunds</span>
                {blindCloseEnabled ? (
                  <span className="text-amber-700 dark:text-amber-300 font-semibold">Hidden (Blind)</span>
                ) : (
                  <span className="tabular-nums text-rose-700 dark:text-rose-400 font-semibold">
                    -{formatMoney(session.cashRefundsMinor, currencySymbol)}
                  </span>
                )}
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-slate-600 dark:text-slate-300 font-medium">Deposits / Withdrawals</span>
                {blindCloseEnabled ? (
                  <span className="text-amber-700 dark:text-amber-300 font-semibold">Hidden (Blind)</span>
                ) : (
                  <span className="tabular-nums text-slate-800 dark:text-slate-200 font-semibold">
                    +{formatMoney(session.cashDepositsMinor, currencySymbol)} / -
                    {formatMoney(session.cashWithdrawalsMinor, currencySymbol)}
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-amber-100/80 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-100">
            No active cash drawer session is open for your account at <strong>{branchName}</strong>.
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap"
          >
            Close
          </button>
          <Link
            to="/cash-register"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl whitespace-nowrap shadow-xs transition-colors"
          >
            Manage Cash Register
          </Link>
        </div>
      </div>
    </div>
  );
}

export function SupervisorPinModal({
  open,
  onClose,
  onVerified,
  organizationId,
  pinHash,
  title = 'Supervisor Override Required',
  subtitle = 'Enter the store Supervisor / Manager Override PIN to authorize this action.',
}: {
  open: boolean;
  onClose: () => void;
  onVerified: () => void;
  organizationId: string;
  pinHash?: string;
  title?: string;
  subtitle?: string;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  React.useEffect(() => {
    if (open) {
      setPin('');
      setError(null);
      setChecking(false);
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinHash) {
      setError('No Supervisor Override PIN is configured. Ask an admin to set one in Settings.');
      return;
    }
    if (!pin.trim()) {
      setError('Enter the supervisor PIN.');
      return;
    }
    setChecking(true);
    setError(null);
    try {
      const ok = await verifySupervisorPin(organizationId, pin.trim(), pinHash);
      if (!ok) {
        setError('Invalid Supervisor PIN. Please try again.');
        return;
      }
      onVerified();
      onClose();
    } catch {
      setError('Unable to verify PIN right now.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/70 p-4">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto my-auto"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-7 h-7 text-amber-600 dark:text-amber-400">
              <ShieldCheck className="w-3.5 h-3.5" />
            </span>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800"
            aria-label="Close PIN modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300">{subtitle}</p>

        {!pinHash && (
          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200">
            No Supervisor Override PIN has been set yet. Configure one under{' '}
            <strong>Settings → Receipt, Payment &amp; Limits</strong>.
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
            Supervisor PIN
          </label>
          <div className="relative">
            <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="••••"
              maxLength={20}
              className="w-full pl-9 pr-3.5 py-2 text-sm font-mono tracking-widest bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
            />
          </div>
        </div>

        {error && (
          <p className="text-xs text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3 py-1.5">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={checking || !pinHash}
            className="px-4 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl disabled:opacity-50 whitespace-nowrap shadow-xs transition-colors"
          >
            {checking ? 'Verifying...' : 'Authorize Override'}
          </button>
        </div>
      </form>
    </div>
  );
}
