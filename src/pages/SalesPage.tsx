import { useMemo, useState } from 'react';
import { Printer, ReceiptText, Search } from 'lucide-react';
import { PrintOptionsModal } from '../components/PrintOptionsModal';
import { ReceiptModal } from '../components/ReceiptModal';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney } from '../lib/money';
import { fetchSaleItems } from '../services/posService';
import type { Sale, SaleItem } from '../types/pos';

export function SalesPage() {
  const { organization, branches, activeBranchId, isSuperAdmin, systemSettings } = useAuth();
  const { sales } = useData();
  const { notify } = useToast();

  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('active');
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [selectedItems, setSelectedItems] = useState<SaleItem[]>([]);
  const [printTarget, setPrintTarget] = useState<{ sale: Sale; items: SaleItem[] } | null>(null);

  const sym = organization?.currencySymbol || 'GH₵';
  const branchMap = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b])),
    [branches]
  );

  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (!isSuperAdmin && s.branchId !== activeBranchId) return false;
      if (isSuperAdmin && branchFilter === 'active' && s.branchId !== activeBranchId) return false;
      if (isSuperAdmin && branchFilter !== 'all' && branchFilter !== 'active' && s.branchId !== branchFilter)
        return false;
      if (!q) return true;
      return (
        s.transactionNumber.toLowerCase().includes(q) ||
        (s.cashierName && s.cashierName.toLowerCase().includes(q)) ||
        (s.customerName && s.customerName.toLowerCase().includes(q))
      );
    });
  }, [sales, isSuperAdmin, activeBranchId, branchFilter, search]);

  const handleOpenReceipt = async (sale: Sale) => {
    if (!organization) return;
    try {
      const items = await fetchSaleItems(sale.saleId, organization.organizationId);
      setSelectedItems(items);
      setSelectedSale(sale);
    } catch (err) {
      notify('error', 'Failed to load receipt', err instanceof Error ? err.message : 'Error');
    }
  };

  const handleDirectPrintReceipt = async (sale: Sale) => {
    if (!organization) return;
    try {
      const items = await fetchSaleItems(sale.saleId, organization.organizationId);
      setPrintTarget({ sale, items });
    } catch (err) {
      notify('error', 'Failed to load receipt', err instanceof Error ? err.message : 'Error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="api-medallion w-10 h-10 text-[#2546D0] dark:text-blue-400 shrink-0">
            <ReceiptText className="w-5 h-5 hubnet-icon-swing-idle" />
          </span>
          <div>
            <h2 className="text-lg font-bold text-[#0F172A] dark:text-white font-display">
              Sales &amp; Receipt Ledger
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Inspect completed transactions, print thermal receipts, and export PDF copies
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white dark:bg-[#111C34] border border-[#CBD8EA] dark:border-slate-700/80 text-xs font-bold text-[#0F172A] dark:text-white font-mono tabular-nums shadow-xs">
          {filteredSales.length} receipt{filteredSales.length === 1 ? '' : 's'}
        </div>
      </div>

      <div className="api-glass-card p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#2546D0] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt number, cashier, or customer..."
            className="w-full pl-10 pr-4 py-2 text-xs rounded-xl border border-[#CBD8EA] dark:border-slate-700 bg-[#F8FAFE] dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#2546D0] focus:bg-white dark:focus:bg-[#0F172A]"
          />
        </div>
        {isSuperAdmin && (
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="px-3.5 py-2 text-xs font-semibold rounded-xl border border-[#CBD8EA] dark:border-slate-700 bg-[#F8FAFE] dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
          >
            <option value="active">Active Branch Only</option>
            <option value="all">All Branches</option>
            {branches.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.branchCode} — {b.branchName}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="api-glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="api-glass-header-strip text-xs text-slate-700 dark:text-slate-200">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Receipt No.</th>
                <th className="text-left px-4 py-3 font-semibold">Date</th>
                <th className="text-left px-4 py-3 font-semibold">Branch</th>
                <th className="text-left px-4 py-3 font-semibold">Cashier</th>
                <th className="text-left px-4 py-3 font-semibold">Customer</th>
                <th className="text-left px-4 py-3 font-semibold">Payment</th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
                <th className="text-right px-4 py-3 font-semibold">Total</th>
                <th className="text-right px-4 py-3 font-semibold">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DAE4F2] dark:divide-slate-800">
              {filteredSales.map((s) => (
                <tr key={s.saleId} className="hover:bg-[#E9EFF8]/70 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="px-4 py-2.5 font-mono text-xs font-bold text-[#0F172A] dark:text-white">
                    {s.transactionNumber}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                    {formatDateTime(s.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                    {branchMap.get(s.branchId)?.branchCode || s.branchId}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                    {s.cashierName || 'Staff'}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                    {s.customerName || 'Walk-in'}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize text-slate-600 dark:text-slate-300">
                    {s.paymentMethod.replace('_', ' ')}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        s.saleStatus === 'completed'
                          ? 'bg-[#D1FAE5] dark:bg-emerald-950/60 text-[#065F46] dark:text-emerald-300'
                          : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {s.saleStatus.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs font-bold tabular-nums text-[#0F172A] dark:text-white">
                    {formatMoney(s.totalMinor, sym)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleOpenReceipt(s)}
                        className="api-pill-btn px-3 py-1 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                      >
                        <ReceiptText className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDirectPrintReceipt(s)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-xs font-semibold text-white shadow-xs transition-colors"
                      >
                        <Printer className="w-3.5 h-3.5 hubnet-icon-swing" />
                        Print
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredSales.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-xs font-medium text-slate-600 dark:text-slate-300">
                    No sales records match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ReceiptModal
        open={Boolean(selectedSale)}
        onClose={() => setSelectedSale(null)}
        organization={organization}
        branch={selectedSale ? branchMap.get(selectedSale.branchId) || null : null}
        settings={systemSettings}
        sale={selectedSale}
        items={selectedItems}
      />

      <PrintOptionsModal
        open={Boolean(printTarget && organization)}
        onClose={() => setPrintTarget(null)}
        document={
          printTarget && organization
            ? {
                kind: 'receipt',
                title: `Receipt ${printTarget.sale.transactionNumber}`,
                organizationName: organization.businessName,
                branchLabel: branchMap.get(printTarget.sale.branchId)?.branchName,
                receiptData: {
                  organization,
                  branch: branchMap.get(printTarget.sale.branchId) || null,
                  settings: systemSettings,
                  sale: printTarget.sale,
                  items: printTarget.items,
                },
              }
            : null
        }
      />
    </div>
  );
}
