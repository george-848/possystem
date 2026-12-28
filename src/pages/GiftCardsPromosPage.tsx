import React, { useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Copy,
  Gift,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Ticket,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney, toMinorUnits } from '../lib/money';
import {
  createPromoCode,
  deleteArchivedGiftCard,
  deleteInactivePromoCode,
  generateGiftCardCode,
  issueGiftCard,
  togglePromoCodeStatus,
  topUpGiftCard,
  updateGiftCardStatus,
} from '../services/vouchersService';
import type { GiftCard, PromoCode, PromoDiscountType } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

export default function GiftCardsPromosPage() {
  const { organization, activeBranchId, hasPermission, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { giftCards, promoCodes, customers } = useCoreData();
  const { notify } = useToast();

  const canManage = hasPermission('sales.create');
  const canDeleteGiftCard =
    hasPermission('sales.approve') ||
    hasPermission('customers.edit') ||
    hasPermission('settings.manage');
  const canDeletePromo =
    hasPermission('sales.approve') ||
    hasPermission('settings.manage') ||
    hasPermission('products.edit');
  const currency = organization?.currencySymbol || 'GH₵';

  const [tab, setTab] = useState<'gift_cards' | 'promos'>('gift_cards');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // Gift card modals
  const [issueOpen, setIssueOpen] = useState(false);
  const [gcCode, setGcCode] = useState(() => generateGiftCardCode());
  const [gcBalanceStr, setGcBalanceStr] = useState('100.00');
  const [gcCustomerId, setGcCustomerId] = useState('');
  const [gcExpiryDate, setGcExpiryDate] = useState('');
  const [gcNotes, setGcNotes] = useState('');

  const [topUpTarget, setTopUpTarget] = useState<GiftCard | null>(null);
  const [topUpAmountStr, setTopUpAmountStr] = useState('50.00');

  // Promo modals
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoCodeStr, setPromoCodeStr] = useState('');
  const [promoDesc, setPromoDesc] = useState('');
  const [promoType, setPromoType] = useState<PromoDiscountType>('percentage');
  const [promoValueStr, setPromoValueStr] = useState('10');
  const [promoMinSpendStr, setPromoMinSpendStr] = useState('');
  const [promoMaxDiscountStr, setPromoMaxDiscountStr] = useState('');
  const [promoMaxUsesStr, setPromoMaxUsesStr] = useState('');
  const [promoStartsAt, setPromoStartsAt] = useState('');
  const [promoEndsAt, setPromoEndsAt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deleteGiftCardTarget, setDeleteGiftCardTarget] = useState<GiftCard | null>(null);
  const [deletePromoTarget, setDeletePromoTarget] = useState<PromoCode | null>(null);
  const [deletingVoucher, setDeletingVoucher] = useState(false);

  const kpis = useMemo(() => {
    const activeCards = giftCards.filter((g) => g.status === 'active');
    const liabilityMinor = activeCards.reduce(
      (sum, g) => sum + Math.max(0, g.currentBalanceMinor || 0),
      0
    );
    const activePromos = promoCodes.filter((p) => p.status === 'active');
    const totalRedemptions = promoCodes.reduce((sum, p) => sum + (p.usedCount || 0), 0);
    return {
      activeCardsCount: activeCards.length,
      liabilityMinor,
      activePromosCount: activePromos.length,
      totalRedemptions,
    };
  }, [giftCards, promoCodes]);

  const filteredGiftCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return giftCards;
    return giftCards.filter(
      (g) =>
        g.code.toLowerCase().includes(q) ||
        (g.issuedToCustomerName || '').toLowerCase().includes(q)
    );
  }, [giftCards, search]);

  const filteredPromos = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return promoCodes;
    return promoCodes.filter(
      (p) =>
        p.code.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q)
    );
  }, [promoCodes, search]);

  const activeRowsCount = tab === 'gift_cards' ? filteredGiftCards.length : filteredPromos.length;
  const pagedGiftCards = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredGiftCards.slice(start, start + pageSize);
  }, [filteredGiftCards, page]);

  const pagedPromos = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredPromos.slice(start, start + pageSize);
  }, [filteredPromos, page]);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      notify('success', 'Code Copied', `${code} copied to clipboard.`);
    } catch {
      notify('info', 'Voucher Code', code);
    }
  };

  const handleIssueGiftCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    const balanceMinor = toMinorUnits(gcBalanceStr);
    if (balanceMinor <= 0) {
      notify('error', 'Invalid Amount', 'Initial gift card balance must be greater than zero.');
      return;
    }
    const cust = customers.find((c) => c.customerId === gcCustomerId);
    setSubmitting(true);
    try {
      const res = await issueGiftCard({
        organizationId: organization.organizationId,
        branchId: activeBranchId || undefined,
        code: gcCode.trim() || undefined,
        initialBalanceMinor: balanceMinor,
        issuedToCustomerId: cust?.customerId,
        issuedToCustomerName: cust?.fullName,
        expiryDate: gcExpiryDate || undefined,
        notes: gcNotes.trim() || undefined,
      });
      notify(
        'success',
        'Gift Card Issued',
        `Card ${res.code} created with ${formatMoney(balanceMinor, currency)}.`
      );
      setIssueOpen(false);
      setGcCode(generateGiftCardCode());
      setGcBalanceStr('100.00');
      setGcCustomerId('');
      setGcExpiryDate('');
      setGcNotes('');
    } catch (err) {
      notify(
        'error',
        'Issue Failed',
        err instanceof Error ? err.message : 'Unable to issue gift card.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !topUpTarget) return;
    const addMinor = toMinorUnits(topUpAmountStr);
    if (addMinor <= 0) {
      notify('error', 'Invalid Amount', 'Enter a positive top-up amount.');
      return;
    }
    setSubmitting(true);
    try {
      const nextBal = await topUpGiftCard({
        giftCardId: topUpTarget.giftCardId,
        organizationId: organization.organizationId,
        amountMinor: addMinor,
      });
      notify(
        'success',
        'Gift Card Topped Up',
        `${topUpTarget.code} balance is now ${formatMoney(nextBal, currency)}.`
      );
      setTopUpTarget(null);
    } catch (err) {
      notify('error', 'Top-Up Failed', err instanceof Error ? err.message : 'Unable to top up.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    const rawVal = Number.parseFloat(promoValueStr);
    if (!Number.isFinite(rawVal) || rawVal <= 0) {
      notify('error', 'Invalid Value', 'Enter a positive discount value.');
      return;
    }
    const discountValue = promoType === 'percentage' ? Math.round(rawVal) : toMinorUnits(promoValueStr);
    const minSpendMinor = promoMinSpendStr ? toMinorUnits(promoMinSpendStr) : undefined;
    const maxDiscountMinor = promoMaxDiscountStr ? toMinorUnits(promoMaxDiscountStr) : undefined;
    const maxUses = promoMaxUsesStr ? Math.max(1, Math.round(Number(promoMaxUsesStr))) : undefined;

    setSubmitting(true);
    try {
      await createPromoCode({
        organizationId: organization.organizationId,
        code: promoCodeStr,
        description: promoDesc.trim() || undefined,
        discountType: promoType,
        discountValue,
        minSpendMinor,
        maxDiscountMinor,
        maxUses,
        startsAt: promoStartsAt || undefined,
        endsAt: promoEndsAt || undefined,
      });
      notify(
        'success',
        'Promo Code Created',
        `Promo ${promoCodeStr.trim().toUpperCase()} is active for checkout.`
      );
      setPromoOpen(false);
      setPromoCodeStr('');
      setPromoDesc('');
      setPromoValueStr('10');
      setPromoMinSpendStr('');
      setPromoMaxDiscountStr('');
      setPromoMaxUsesStr('');
      setPromoStartsAt('');
      setPromoEndsAt('');
    } catch (err) {
      notify(
        'error',
        'Create Promo Failed',
        err instanceof Error ? err.message : 'Unable to create promo code.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDeleteGiftCard = async () => {
    if (!organization || !deleteGiftCardTarget) return;
    setDeletingVoucher(true);
    try {
      await deleteArchivedGiftCard({
        giftCardId: deleteGiftCardTarget.giftCardId,
        organizationId: organization.organizationId,
      });
      notify('success', 'Gift Card Deleted', `${deleteGiftCardTarget.code} permanently removed.`);
      setDeleteGiftCardTarget(null);
    } catch (err) {
      notify(
        'error',
        'Delete Failed',
        err instanceof Error ? err.message : 'Unable to permanently delete gift card.'
      );
    } finally {
      setDeletingVoucher(false);
    }
  };

  const handleConfirmDeletePromo = async () => {
    if (!organization || !deletePromoTarget) return;
    setDeletingVoucher(true);
    try {
      await deleteInactivePromoCode({
        promoId: deletePromoTarget.promoId,
        organizationId: organization.organizationId,
      });
      notify('success', 'Promo Code Deleted', `${deletePromoTarget.code} permanently removed.`);
      setDeletePromoTarget(null);
    } catch (err) {
      notify(
        'error',
        'Delete Failed',
        err instanceof Error ? err.message : 'Unable to permanently delete promo code.'
      );
    } finally {
      setDeletingVoucher(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Sales / Gift Cards & Promos"
        title="Gift Cards & Promo Codes"
        subtitle="Issue gift cards, check balances, and run discount codes."
        icon={<Gift className="w-5 h-5" />}
        actions={
          canManage ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setGcCode(generateGiftCardCode());
                  setIssueOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-2 text-xs font-semibold text-[#0F172A] dark:text-white cursor-pointer"
              >
                <Gift className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                Issue Gift Card
              </button>
              <button
                type="button"
                onClick={() => setPromoOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Promo Code
              </button>
            </div>
          ) : undefined
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Active Gift Cards"
          value={kpis.activeCardsCount}
          icon={<Gift className="w-4 h-4" />}
          iconTone="teal"
          subtitle="Redeemable stored-value cards"
        />
        <KpiCard
          title="Outstanding Card Liability"
          value={formatMoney(kpis.liabilityMinor, currency)}
          icon={<Wallet className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Remaining redeemable balance"
        />
        <KpiCard
          title="Active Promo Codes"
          value={kpis.activePromosCount}
          icon={<Ticket className="w-4 h-4" />}
          iconTone="success"
          subtitle="Live checkout campaigns"
        />
        <KpiCard
          title="Total Promo Uses"
          value={kpis.totalRedemptions}
          icon={<Tag className="w-4 h-4" />}
          iconTone="warning"
          subtitle="Completed redemptions"
        />
      </div>
      )}

      {/* Tabs + Search */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setTab('gift_cards');
              setPage(1);
            }}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
 tab === 'gift_cards'
 ? 'bg-[#2563EB] text-white'
 : 'bg-[#F8FAFC] dark:bg-slate-800 text-slate-600 dark:text-slate-300'
 }`}
          >
            Gift Cards ({giftCards.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('promos');
              setPage(1);
            }}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
 tab === 'promos'
 ? 'bg-[#2563EB] text-white'
 : 'bg-[#F8FAFC] dark:bg-slate-800 text-slate-600 dark:text-slate-300'
 }`}
          >
            Promo Codes ({promoCodes.length})
          </button>
        </div>

        <div className="relative sm:w-72">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={tab === 'gift_cards' ? 'Search card code or holder...' : 'Search promo code...'}
            className="w-full pl-9 pr-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
          />
        </div>
      </div>

      {/* Table Content */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        {tab === 'gift_cards' ? (
          filteredGiftCards.length === 0 ? (
            <EmptyState
              icon={<Gift className="w-5 h-5" />}
              title="No gift cards issued yet"
              description="Issue digital or physical gift cards with redeemable balances for POS checkout."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="py-2.5 px-4">Card Code</th>
                    <th className="py-2.5 px-4">Issued To</th>
                    <th className="py-2.5 px-4 text-right">Initial</th>
                    <th className="py-2.5 px-4 text-right">Remaining</th>
                    <th className="py-2.5 px-4">Expiry</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                  {pagedGiftCards.map((gc) => (
                    <tr key={gc.giftCardId} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4">
                        <div className="inline-flex items-center gap-1.5">
                          <span className="font-mono font-bold text-[#0F172A] dark:text-white">
                            {gc.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyCode(gc.code)}
                            className="p-1 text-slate-400 hover:text-[#2563EB] cursor-pointer"
                            title="Copy gift card code"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {formatDateTime(gc.createdAt)}
                        </p>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-200">
                        {gc.issuedToCustomerName || 'Bearer / Walk-in'}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {formatMoney(gc.initialBalanceMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-bold text-[#0F172A] dark:text-white">
                        {formatMoney(gc.currentBalanceMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                        {gc.expiryDate || 'No Expiry'}
                      </td>
                      <td className="py-2.5 px-4 capitalize">
                        <StatusBadge
                          tone={
                            gc.status === 'active'
                              ? 'success'
                              : gc.status === 'depleted'
                                ? 'neutral'
                                : 'danger'
                          }
                        >
                          {gc.status}
                        </StatusBadge>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {(canManage || canDeleteGiftCard) && (
                          <div className="inline-flex items-center gap-1.5">
                            {canManage && gc.status !== 'disabled' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTopUpTarget(gc);
                                  setTopUpAmountStr('50.00');
                                }}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 cursor-pointer"
                              >
                                Top Up
                              </button>
                            )}
                            {canManage && (
                              <button
                                type="button"
                                onClick={() =>
                                  organization &&
                                  void updateGiftCardStatus({
                                    giftCardId: gc.giftCardId,
                                    organizationId: organization.organizationId,
                                    status: gc.status === 'disabled' ? 'active' : 'disabled',
                                  }).then(() =>
                                    notify(
                                      'success',
                                      'Gift Card Updated',
                                      `${gc.code} is now ${gc.status === 'disabled' ? 'active' : 'disabled'}.`
                                    )
                                  )
                                }
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                              >
                                {gc.status === 'disabled' ? 'Enable' : 'Disable'}
                              </button>
                            )}
                            {canDeleteGiftCard &&
                              ['disabled', 'expired', 'depleted'].includes(gc.status) && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteGiftCardTarget(gc)}
                                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                                  title="Delete Gift Card Permanently"
                                  aria-label={`Delete gift card ${gc.code} permanently`}
                                >
                                  <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                                </button>
                              )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredPromos.length === 0 ? (
          <EmptyState
            icon={<Ticket className="w-5 h-5" />}
            title="No promo codes created yet"
            description="Create percentage or fixed-amount promo codes with optional min spend, max cap, and date windows."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <tr>
                  <th className="py-2.5 px-4">Promo Code</th>
                  <th className="py-2.5 px-4">Discount</th>
                  <th className="py-2.5 px-4">Rules &amp; Window</th>
                  <th className="py-2.5 px-4 text-right">Uses</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                {pagedPromos.map((pr) => (
                  <tr key={pr.promoId} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="font-mono font-bold text-[#0F172A] dark:text-white">
                          {pr.code}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyCode(pr.code)}
                          className="p-1 text-slate-400 hover:text-[#2563EB] cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {pr.description && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {pr.description}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-4 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                      {pr.discountType === 'percentage'
                        ? `${pr.discountValue}% OFF`
                        : `${formatMoney(pr.discountValue, currency)} OFF`}
                    </td>
                    <td className="py-2.5 px-4 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                      <div>
                        {pr.minSpendMinor ? `Min spend: ${formatMoney(pr.minSpendMinor, currency)}` : 'No minimum'}
                        {pr.maxDiscountMinor
                          ? ` · Cap: ${formatMoney(pr.maxDiscountMinor, currency)}`
                          : ''}
                      </div>
                      {(pr.startsAt || pr.endsAt) && (
                        <div className="font-mono text-slate-500">
                          {pr.startsAt || 'Any'} → {pr.endsAt || 'No end'}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-[#0F172A] dark:text-white">
                      {pr.usedCount}
                      {pr.maxUses ? ` / ${pr.maxUses}` : ' / ∞'}
                    </td>
                    <td className="py-2.5 px-4 capitalize">
                      <StatusBadge tone={pr.status === 'active' ? 'success' : 'neutral'}>
                        {pr.status}
                      </StatusBadge>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {(canManage || canDeletePromo) && (
                        <div className="inline-flex items-center gap-1.5">
                          {canManage && (
                            <button
                              type="button"
                              onClick={() =>
                                organization &&
                                void togglePromoCodeStatus({
                                  promoId: pr.promoId,
                                  organizationId: organization.organizationId,
                                  status: pr.status === 'active' ? 'inactive' : 'active',
                                }).then(() =>
                                  notify(
                                    'success',
                                    'Promo Status Updated',
                                    `${pr.code} is now ${pr.status === 'active' ? 'inactive' : 'active'}.`
                                  )
                                )
                              }
                              className="rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              {pr.status === 'active' ? (
                                <>
                                  <Ban className="w-3 h-3 text-rose-500" />
                                  Deactivate
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                                  Activate
                                </>
                              )}
                            </button>
                          )}
                          {canDeletePromo && pr.status === 'inactive' && (
                            <button
                              type="button"
                              onClick={() => setDeletePromoTarget(pr)}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                              title="Delete Promo Code Permanently"
                              aria-label={`Delete promo code ${pr.code} permanently`}
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeRowsCount > 0 && (
          <TablePagination
            page={page}
            pageSize={pageSize}
            totalItems={activeRowsCount}
            onPageChange={setPage}
          />
        )}
      </div>

      {/* Issue Gift Card Modal */}
      {issueOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/70 p-4">
          <form
            onSubmit={(e) => void handleIssueGiftCard(e)}
            className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
                <Gift className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                Issue New Gift Card
              </h3>
              <button
                type="button"
                onClick={() => setIssueOpen(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Gift Card Code *
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  value={gcCode}
                  onChange={(e) => setGcCode(e.target.value.toUpperCase())}
                  className="flex-1 px-3 py-2 text-sm font-mono uppercase border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  type="button"
                  onClick={() => setGcCode(generateGiftCardCode())}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-2 cursor-pointer"
                  title="Generate Random Code"
                >
                  <RefreshCw className="w-4 h-4 text-[#2563EB]" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Initial Value ({currency}) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={gcBalanceStr}
                onChange={(e) => setGcBalanceStr(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Assign Customer (Optional)
                </label>
                <select
                  value={gcCustomerId}
                  onChange={(e) => setGcCustomerId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="">Any / Bearer</option>
                  {customers.map((c) => (
                    <option key={c.customerId} value={c.customerId}>
                      {c.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Expiry Date (Optional)
                </label>
                <input
                  type="date"
                  value={gcExpiryDate}
                  onChange={(e) => setGcExpiryDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Notes (Optional)
              </label>
              <input
                type="text"
                value={gcNotes}
                onChange={(e) => setGcNotes(e.target.value)}
                placeholder="e.g. Holiday gift voucher"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIssueOpen(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Issuing...' : 'Issue Gift Card'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Top Up Gift Card Modal */}
      {topUpTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/70 p-4">
          <form
            onSubmit={(e) => void handleTopUp(e)}
            className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
              Top Up {topUpTarget.code}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Current Balance:{' '}
              <strong className="font-mono">
                {formatMoney(topUpTarget.currentBalanceMinor, currency)}
              </strong>
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Add Funds ({currency}) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={topUpAmountStr}
                onChange={(e) => setTopUpAmountStr(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setTopUpTarget(null)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
              >
                {submitting ? 'Saving...' : 'Add Funds'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Promo Code Modal */}
      {promoOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/70 p-4">
          <form
            onSubmit={(e) => void handleCreatePromo(e)}
            className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
                <Ticket className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                Create Promo Voucher Code
              </h3>
              <button
                type="button"
                onClick={() => setPromoOpen(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Promo Code *
                </label>
                <input
                  type="text"
                  required
                  value={promoCodeStr}
                  onChange={(e) => setPromoCodeStr(e.target.value.toUpperCase())}
                  placeholder="e.g. SAVE15"
                  className="w-full px-3 py-2 text-sm font-mono uppercase border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Description
                </label>
                <input
                  type="text"
                  value={promoDesc}
                  onChange={(e) => setPromoDesc(e.target.value)}
                  placeholder="Weekend Flash Sale"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Discount Type *
                </label>
                <select
                  value={promoType}
                  onChange={(e) => setPromoType(e.target.value as PromoDiscountType)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed">Fixed Amount ({currency})</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  {promoType === 'percentage' ? 'Discount % (1-100) *' : `Discount (${currency}) *`}
                </label>
                <input
                  type="number"
                  required
                  min={promoType === 'percentage' ? '1' : '0.01'}
                  max={promoType === 'percentage' ? '100' : undefined}
                  step={promoType === 'percentage' ? '1' : '0.01'}
                  value={promoValueStr}
                  onChange={(e) => setPromoValueStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Min Spend ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={promoMinSpendStr}
                  onChange={(e) => setPromoMinSpendStr(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Max Discount Cap ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={promoMaxDiscountStr}
                  onChange={(e) => setPromoMaxDiscountStr(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Max Redemptions
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={promoMaxUsesStr}
                  onChange={(e) => setPromoMaxUsesStr(e.target.value)}
                  placeholder="Unlimited"
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Starts
                  </label>
                  <input
                    type="date"
                    value={promoStartsAt}
                    onChange={(e) => setPromoStartsAt(e.target.value)}
                    className="w-full px-2 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Ends
                  </label>
                  <input
                    type="date"
                    value={promoEndsAt}
                    onChange={(e) => setPromoEndsAt(e.target.value)}
                    className="w-full px-2 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPromoOpen(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Creating...' : 'Create Promo Code'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteGiftCardTarget)}
        destructive
        loading={deletingVoucher}
        confirmLabel="Delete Permanently"
        title={
          deleteGiftCardTarget
            ? `Permanently Delete Gift Card "${deleteGiftCardTarget.code}"?`
            : 'Delete Gift Card?'
        }
        description={
          deleteGiftCardTarget
            ? `This will permanently delete ${deleteGiftCardTarget.status} gift card "${deleteGiftCardTarget.code}"${
                deleteGiftCardTarget.currentBalanceMinor > 0
                  ? ` (remaining balance: ${formatMoney(deleteGiftCardTarget.currentBalanceMinor, currency)})`
                  : ''
              }. Historical sales receipts remain preserved. This action cannot be undone.`
            : ''
        }
        onConfirm={() => void handleConfirmDeleteGiftCard()}
        onCancel={() => {
          if (!deletingVoucher) setDeleteGiftCardTarget(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deletePromoTarget)}
        destructive
        loading={deletingVoucher}
        confirmLabel="Delete Permanently"
        title={
          deletePromoTarget
            ? `Permanently Delete Promo Code "${deletePromoTarget.code}"?`
            : 'Delete Promo Code?'
        }
        description={
          deletePromoTarget
            ? `This will permanently delete inactive promo code "${deletePromoTarget.code}". Historical sales referencing this promo remain preserved. This action cannot be undone.`
            : ''
        }
        onConfirm={() => void handleConfirmDeletePromo()}
        onCancel={() => {
          if (!deletingVoucher) setDeletePromoTarget(null);
        }}
      />
    </div>
  );
}
