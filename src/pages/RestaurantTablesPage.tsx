import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Coins,
  Plus,
  Settings,
  ShoppingCart,
  Split,
  Table2,
  Trash2,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { KpiCard, PageHeader, StatusBadge } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  computeEqualBillSplits,
  loadDiningTables,
  loadStaffTips,
  saveDiningTables,
  saveStaffTips,
} from '../lib/extensionsStore';
import {
  saveExtensionDocCloud,
  subscribeExtensionDocCloud,
} from '../services/extensionsCloudService';
import { formatDateTime, formatMoney, toMinorUnits } from '../lib/money';
import {
  isRestaurantKdsActive,
  isRestaurantOrderDetailsActive,
} from '../lib/restaurantRouting';
import type { DiningTable, DiningTableStatus, StaffTipRecord, TableSplitShare } from '../types/extensions';
import { isCashierOnlyRole } from '../lib/permissions';

const TABLE_TONE: Record<DiningTableStatus, 'success' | 'info' | 'warning' | 'neutral'> = {
  available: 'success',
  occupied: 'info',
  bill_requested: 'warning',
  reserved: 'neutral',
};

export default function RestaurantTablesPage() {
  const { organization, systemSettings, activeBranchId, activeBranch, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { notify } = useToast();

  const orgId = organization?.organizationId || '';
  const branchId = activeBranchId || 'main';
  const sym = organization?.currencySymbol || 'GH₵';
  const tableMapActive = isRestaurantOrderDetailsActive(systemSettings);
  const kdsActive = isRestaurantKdsActive(systemSettings);

  const [allTables, setAllTables] = useState<DiningTable[]>(() => loadDiningTables(orgId));
  const [allTips, setAllTips] = useState<StaffTipRecord[]>(() => loadStaffTips(orgId));
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);

  useEffect(() => {
    setAllTables(loadDiningTables(orgId));
    setAllTips(loadStaffTips(orgId));
    setSelectedTableId(null);
    if (!orgId) return;
    const unsubTables = subscribeExtensionDocCloud<DiningTable[]>(orgId, 'dining_tables', (t) => {
      if (Array.isArray(t)) setAllTables(t);
    });
    const unsubTips = subscribeExtensionDocCloud<StaffTipRecord[]>(orgId, 'staff_tips', (t) => {
      if (Array.isArray(t)) setAllTips(t);
    });
    return () => {
      unsubTables();
      unsubTips();
    };
  }, [orgId, branchId]);

  const tables = useMemo(
    () => allTables.filter((t) => t.branchId === branchId),
    [allTables, branchId]
  );

  const tips = useMemo(
    () => allTips.filter((t) => t.branchId === branchId),
    [allTips, branchId]
  );

  // Add table form
  const [tableNumber, setTableNumber] = useState('');
  const [zone, setZone] = useState('Main Hall');
  const [capacity, setCapacity] = useState('4');

  // Split bill calculator
  const [billAmountStr, setBillAmountStr] = useState('240.00');
  const [splitCount, setSplitCount] = useState('3');
  const [splits, setSplits] = useState<TableSplitShare[]>([]);

  // Tip recorder
  const [tipServer, setTipServer] = useState('');
  const [tipAmountStr, setTipAmountStr] = useState('20.00');
  const [tipMethod, setTipMethod] = useState<StaffTipRecord['paymentMethod']>('cash');

  const persistAllTables = (next: DiningTable[]) => {
    setAllTables(next);
    saveDiningTables(orgId, next);
    void saveExtensionDocCloud(orgId, 'dining_tables', next).catch(() => {});
  };

  const persistAllTips = (next: StaffTipRecord[]) => {
    setAllTips(next);
    saveStaffTips(orgId, next);
    void saveExtensionDocCloud(orgId, 'staff_tips', next).catch(() => {});
  };

  const handleAddTable = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tableNumber.trim().toUpperCase();
    if (!cleaned) return;
    if (tables.some((t) => t.tableNumber.toUpperCase() === cleaned)) {
      notify('error', 'Duplicate Table', `Table ${cleaned} already exists in this branch.`);
      return;
    }
    const t: DiningTable = {
      tableId: `tbl_${Date.now().toString(36)}`,
      organizationId: orgId,
      branchId,
      tableNumber: cleaned,
      zone: zone.trim() || 'Main Hall',
      capacity: Math.max(1, Math.min(30, Math.round(Number(capacity) || 4))),
      status: 'available',
    };
    persistAllTables([...allTables, t]);
    setTableNumber('');
    notify('success', 'Table Added', `Table ${t.tableNumber} added to ${t.zone}.`);
  };

  const handleStatusChange = (tableId: string, status: DiningTableStatus) => {
    persistAllTables(
      allTables.map((t) =>
        t.tableId === tableId
          ? {
              ...t,
              status,
              openedAtIso: status === 'occupied' ? t.openedAtIso || new Date().toISOString() : undefined,
            }
          : t
      )
    );
  };

  const handleRemoveTable = (tableId: string) => {
    persistAllTables(allTables.filter((x) => x.tableId !== tableId));
    if (selectedTableId === tableId) setSelectedTableId(null);
  };

  const handleComputeSplits = () => {
    const totalMinor = toMinorUnits(Number(billAmountStr) || 0);
    const parts = Math.max(1, Math.min(20, Math.round(Number(splitCount) || 2)));
    setSplits(computeEqualBillSplits(totalMinor, parts));
  };

  const handleRecordTip = (e: React.FormEvent) => {
    e.preventDefault();
    const amountMinor = toMinorUnits(Number(tipAmountStr) || 0);
    if (!tipServer.trim() || amountMinor <= 0) {
      notify('error', 'Missing Details', 'Enter server name and tip amount.');
      return;
    }
    const activeTable = tables.find((t) => t.tableId === selectedTableId);
    const entry: StaffTipRecord = {
      tipId: `tip_${Date.now().toString(36)}`,
      organizationId: orgId,
      branchId,
      tableNumber: activeTable?.tableNumber,
      serverName: tipServer.trim(),
      amountMinor,
      paymentMethod: tipMethod,
      createdAtIso: new Date().toISOString(),
    };
    persistAllTips([entry, ...allTips]);
    setTipServer('');
    notify('success', 'Tip Recorded', `${formatMoney(amountMinor, sym)} logged for ${entry.serverName}.`);
  };

  const zones = useMemo(() => Array.from(new Set(tables.map((t) => t.zone))).sort(), [tables]);
  const tipsByServer = useMemo(() => {
    const map = new Map<string, number>();
    for (const tip of tips) {
      map.set(tip.serverName, (map.get(tip.serverName) || 0) + tip.amountMinor);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [tips]);

  const totalTipsMinor = tips.reduce((s, t) => s + t.amountMinor, 0);
  const occupiedCount = tables.filter((t) => t.status === 'occupied' || t.status === 'bill_requested').length;

  if (!tableMapActive) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Tables & Split Bills"
          subtitle="Manage dining tables, split bills, and tips."
          breadcrumb="Core / Table Map"
          icon={<Table2 className="w-5 h-5" />}
        />
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 max-w-lg mx-auto text-center space-y-3">
          <UtensilsCrossed className="w-10 h-10 text-amber-500 mx-auto" />
          <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
            Restaurant Table Map is Disabled
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            This workspace is currently in standard retail mode. An Owner or Admin can enable the Restaurant Module and <strong>Tables, Order Details &amp; Notes</strong> inside System Settings &rarr; Restaurant &amp; Printers.
          </p>
          <Link
            to="/settings?tab=restaurant"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
          >
            <Settings className="w-3.5 h-3.5" />
            Open Restaurant Settings
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Tables & Split Bills"
        subtitle={`Live tables, split bills, and tips for ${activeBranch?.branchName || 'this branch'}.`}
        breadcrumb="Core / Table Map"
        icon={<Table2 className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/pos"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              POS Terminal
            </Link>
            {kdsActive && (
              <Link
                to="/kds"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs font-semibold text-[#0F172A] dark:text-white"
              >
                <UtensilsCrossed className="w-3.5 h-3.5 text-amber-500" />
                Kitchen &amp; Bar Display
              </Link>
            )}
            <Link
              to="/settings?tab=restaurant"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <Settings className="w-3.5 h-3.5" />
              Table Settings
            </Link>
          </div>
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard title="Total Tables" value={tables.length} icon={<Table2 className="w-4 h-4" />} iconTone="blue" />
        <KpiCard title="Occupied / Check" value={occupiedCount} icon={<Users className="w-4 h-4" />} iconTone={occupiedCount > 0 ? 'warning' : 'success'} />
        <KpiCard title="Available" value={tables.filter((t) => t.status === 'available').length} icon={<CheckCircle2 className="w-4 h-4" />} iconTone="success" />
        <KpiCard title="Tips Logged" value={formatMoney(totalTipsMinor, sym)} icon={<Coins className="w-4 h-4" />} iconTone="teal" />
      </div>
      )}

      <form onSubmit={handleAddTable} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs items-end">
        <div>
          <label className="block font-semibold mb-1">Table Number / Label</label>
          <input required value={tableNumber} onChange={(e) => setTableNumber(e.target.value)} placeholder="T-01, Booth A" className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]" />
        </div>
        <div>
          <label className="block font-semibold mb-1">Floor Zone</label>
          <input value={zone} onChange={(e) => setZone(e.target.value)} placeholder="Main Hall, Patio, VIP" className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]" />
        </div>
        <div>
          <label className="block font-semibold mb-1">Seats</label>
          <input type="number" min={1} max={30} value={capacity} onChange={(e) => setCapacity(e.target.value)} className="w-full px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]" />
        </div>
        <button type="submit" className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold">
          <Plus className="w-3.5 h-3.5" /> Add Table
        </button>
      </form>

      <div className="space-y-4">
        {zones.map((z) => (
          <div key={z} className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">{z}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {tables
                .filter((t) => t.zone === z)
                .map((t) => (
                  <div
                    key={t.tableId}
                    onClick={() => setSelectedTableId(t.tableId)}
                    className={`bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-2.5 cursor-pointer transition-all ${
 selectedTableId === t.tableId ? 'ring-2 ring-[#2563EB]' : ''
 }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-base font-extrabold text-[#0F172A] dark:text-white">{t.tableNumber}</p>
                        <p className="text-[11px] text-slate-500">{t.capacity} seats</p>
                      </div>
                      <StatusBadge tone={TABLE_TONE[t.status]}>{t.status.replace('_', ' ')}</StatusBadge>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <select
                        value={t.status}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => handleStatusChange(t.tableId, e.target.value as DiningTableStatus)}
                        className="flex-1 px-2 py-1 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                      >
                        <option value="available">Available</option>
                        <option value="occupied">Occupied</option>
                        <option value="bill_requested">Bill Requested</option>
                        <option value="reserved">Reserved</option>
                      </select>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveTable(t.tableId);
                        }}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        aria-label="Remove table"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <Link
                      to={`/pos?orderType=dine_in&table=${encodeURIComponent(t.tableNumber)}`}
                      onClick={(e) => e.stopPropagation()}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300 text-[11px] font-semibold hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
                    >
                      <ShoppingCart className="w-3 h-3" />
                      Take Order for {t.tableNumber}
                    </Link>
                  </div>
                ))}
            </div>
          </div>
        ))}
        {tables.length === 0 && (
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 text-center text-xs text-slate-500 space-y-2">
            <p>No dining tables added for this branch yet. Add your first table above or in Restaurant &amp; Printers settings.</p>
            <Link
              to="/settings?tab=restaurant"
              className="inline-flex items-center gap-1 text-[#2563EB] dark:text-blue-400 font-semibold hover:underline"
            >
              <Settings className="w-3.5 h-3.5" /> Go to Restaurant &amp; Printers Settings
            </Link>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-1.5">
            <Split className="w-4 h-4 text-[#2563EB]" /> Split Bill Calculator
          </h3>
          <div className="grid grid-cols-3 gap-2 items-end">
            <div>
              <label className="block font-semibold mb-1">Bill Total ({sym})</label>
              <input type="number" step="0.01" min={0} value={billAmountStr} onChange={(e) => setBillAmountStr(e.target.value)} className="w-full px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Guests</label>
              <input type="number" min={1} max={20} value={splitCount} onChange={(e) => setSplitCount(e.target.value)} className="w-full px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]" />
            </div>
            <button type="button" onClick={handleComputeSplits} className="h-9 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold">
              Split Equally
            </button>
          </div>
          {splits.length > 0 && (
            <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 pt-2">
              {splits.map((s) => (
                <div key={s.shareId} className="py-2 flex items-center justify-between gap-2">
                  <span className="font-semibold">{s.label}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold">{formatMoney(s.amountMinor, sym)}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSplits((prev) =>
                          prev.map((x) => (x.shareId === s.shareId ? { ...x, paid: !x.paid } : x))
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg font-semibold ${
                        s.paid ? 'bg-emerald-600 text-white' : 'border border-[#E2E8F0] dark:border-slate-700'
                      }`}
                    >
                      {s.paid ? 'Paid ✓' : 'Mark Paid'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-1.5">
            <Coins className="w-4 h-4 text-emerald-600" /> Staff Tips Tracker
          </h3>
          <form onSubmit={handleRecordTip} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input required value={tipServer} onChange={(e) => setTipServer(e.target.value)} placeholder="Server name" className="sm:col-span-2 px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]" />
            <input type="number" step="0.01" min={0.1} value={tipAmountStr} onChange={(e) => setTipAmountStr(e.target.value)} className="px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]" />
            <select value={tipMethod} onChange={(e) => setTipMethod(e.target.value as StaffTipRecord['paymentMethod'])} className="px-2 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]">
              <option value="cash">Cash</option>
              <option value="mobile_money">MoMo</option>
              <option value="card">Card</option>
            </select>
            <button type="submit" className="sm:col-span-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">
              Record Tip {selectedTableId ? `for ${tables.find((t) => t.tableId === selectedTableId)?.tableNumber || ''}` : ''}
            </button>
          </form>

          {tipsByServer.length > 0 && (
            <div className="pt-2 border-t border-[#E2E8F0] dark:border-slate-800 space-y-1.5">
              <p className="font-bold text-slate-600 dark:text-slate-300">Tips Leaderboard</p>
              {tipsByServer.map(([name, total]) => (
                <div key={name} className="flex justify-between font-mono">
                  <span className="font-sans font-semibold">{name}</span>
                  <span className="font-bold text-emerald-600">{formatMoney(total, sym)}</span>
                </div>
              ))}
            </div>
          )}

          {tips.length > 0 && (
            <div className="max-h-32 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800 pt-1 text-[11px] text-slate-500">
              {tips.slice(0, 8).map((t) => (
                <div key={t.tipId} className="py-1 flex justify-between">
                  <span>{t.serverName} {t.tableNumber ? `(${t.tableNumber})` : ''} · {t.paymentMethod}</span>
                  <span className="font-mono">{formatMoney(t.amountMinor, sym)} · {formatDateTime(t.createdAtIso)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
