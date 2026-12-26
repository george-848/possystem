import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bell,
  BellOff,
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  Printer,
  RotateCcw,
  Settings,
  Table2,
  UtensilsCrossed,
  Volume2,
  Wine,
} from 'lucide-react';
import { PageHeader } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { printLinesViaBrowser } from '../lib/escposPrinter';
import { canUserAccessLocation } from '../lib/multiLocationInventory';
import {
  buildTicketLinesFromTicket,
  getKdsWarningMinutes,
  getOrderTypeLabel,
  getStationTypeLabel,
  isRestaurantKdsActive,
  isRestaurantOrderDetailsActive,
} from '../lib/restaurantRouting';
import { isSuperAdminOrAccountOwner } from '../lib/permissions';
import { reprintOrderTicket, updateOrderTicketStatus } from '../services/restaurantService';
import type { OrderTicket, OrderTicketStatus } from '../types/pos';

function getTicketTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'string') return Date.parse(val) || 0;
  if (typeof val === 'object') {
    const ts = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.seconds === 'number') {
      return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1_000_000);
    }
  }
  return 0;
}

function playNewOrderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function KitchenDisplayPage() {
  const { userProfile, userRole, organization, systemSettings, activeBranchId, activeBranch } = useAuth();
  const { inventoryLocations, orderTickets, printers } = useCoreData();
  const { memberships } = useEntitlements();
  const { notify } = useToast();

  const kdsActive = isRestaurantKdsActive(systemSettings);
  const tableMapActive = isRestaurantOrderDetailsActive(systemSettings);
  const warningMinutes = getKdsWarningMinutes(systemSettings);
  const isOwnerOrAdmin = isSuperAdminOrAccountOwner({
    user: userProfile,
    role: userRole,
    organization,
    memberships,
  });

  const [selectedLocationId, setSelectedLocationId] = useState<string>('all');
  const [statusTab, setStatusTab] = useState<'active' | 'ready' | 'done' | 'all'>('active');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [showAllDay, setShowAllDay] = useState(false);
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const seenTicketIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);

  // Refresh elapsed wait timers every 15s
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const allowedLocations = useMemo(() => {
    const activeInBranch = inventoryLocations.filter(
      (l) => l.branchId === activeBranchId && l.status === 'active'
    );
    if (isOwnerOrAdmin) return activeInBranch;
    return activeInBranch.filter((loc) =>
      canUserAccessLocation(userProfile, userRole, loc)
    );
  }, [inventoryLocations, activeBranchId, isOwnerOrAdmin, userProfile, userRole]);

  const allowedLocationIds = useMemo(
    () => new Set(allowedLocations.map((l) => l.locationId)),
    [allowedLocations]
  );

  // Only show station tabs that have either KDS enabled, kitchen/bar/prep stationType, or tickets
  const stationTabs = useMemo(() => {
    const locIdsWithTickets = new Set(orderTickets.map((t) => t.locationId));
    return allowedLocations.filter(
      (l) =>
        l.isKdsEnabled ||
        l.stationType === 'kitchen' ||
        l.stationType === 'bar' ||
        l.stationType === 'prep' ||
        locIdsWithTickets.has(l.locationId)
    );
  }, [allowedLocations, orderTickets]);

  // If restricted user only has 1 station, default straight to it
  useEffect(() => {
    if (!isOwnerOrAdmin && stationTabs.length === 1 && selectedLocationId === 'all') {
      setSelectedLocationId(stationTabs[0].locationId);
    }
  }, [isOwnerOrAdmin, stationTabs, selectedLocationId]);

  const visibleBranchTickets = useMemo(() => {
    return orderTickets.filter((t) => {
      if (t.branchId !== activeBranchId) return false;
      if (!isOwnerOrAdmin && !allowedLocationIds.has(t.locationId)) return false;
      if (selectedLocationId !== 'all' && t.locationId !== selectedLocationId) return false;
      return true;
    });
  }, [orderTickets, activeBranchId, isOwnerOrAdmin, allowedLocationIds, selectedLocationId]);

  // Play chime when a brand-new pending ticket arrives
  useEffect(() => {
    if (!kdsActive) return;
    if (!initializedRef.current) {
      seenTicketIdsRef.current = new Set(visibleBranchTickets.map((t) => t.ticketId));
      initializedRef.current = true;
      return;
    }
    let hasNewPending = false;
    for (const t of visibleBranchTickets) {
      if (!seenTicketIdsRef.current.has(t.ticketId)) {
        seenTicketIdsRef.current.add(t.ticketId);
        if (t.status === 'pending' || t.ticketType === 'void') {
          hasNewPending = true;
        }
      }
    }
    if (hasNewPending && soundEnabled) {
      playNewOrderChime();
    }
  }, [visibleBranchTickets, soundEnabled, kdsActive]);

  const filteredTickets = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const todayMs = startOfDay.getTime();

    const list = visibleBranchTickets.filter((t) => {
      if (statusTab === 'active') return t.status === 'pending' || t.status === 'preparing';
      if (statusTab === 'ready') return t.status === 'ready';
      if (statusTab === 'done') return t.status === 'served' || t.status === 'cancelled';
      return getTicketTimestampMs(t.createdAt) >= todayMs || t.status === 'pending' || t.status === 'preparing';
    });

    // Oldest active orders first so cooks work FIFO
    if (statusTab === 'active' || statusTab === 'ready') {
      return [...list].sort(
        (a, b) => getTicketTimestampMs(a.createdAt) - getTicketTimestampMs(b.createdAt)
      );
    }
    return list;
  }, [visibleBranchTickets, statusTab]);

  const counts = useMemo(() => {
    let pending = 0;
    let preparing = 0;
    let ready = 0;
    let done = 0;
    for (const t of visibleBranchTickets) {
      if (t.status === 'pending') pending += 1;
      else if (t.status === 'preparing') preparing += 1;
      else if (t.status === 'ready') ready += 1;
      else done += 1;
    }
    return { pending, preparing, active: pending + preparing, ready, done };
  }, [visibleBranchTickets]);

  const allDaySummary = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; unit: string }>();
    for (const t of visibleBranchTickets) {
      if (t.ticketType === 'void' || (t.status !== 'pending' && t.status !== 'preparing')) continue;
      for (const item of t.items) {
        const key = `${item.productId}::${item.unitCode || ''}`;
        const prev = map.get(key);
        if (prev) {
          prev.qty += item.quantity;
        } else {
          map.set(key, { name: item.productName, qty: item.quantity, unit: item.unitCode || '' });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.qty - a.qty);
  }, [visibleBranchTickets]);

  const handleStatusChange = async (ticket: OrderTicket, nextStatus: OrderTicketStatus) => {
    setBusyTicketId(ticket.ticketId);
    try {
      await updateOrderTicketStatus(ticket.ticketId, nextStatus);
    } catch (err) {
      notify(
        'error',
        'Status Update Failed',
        err instanceof Error ? err.message : 'Unable to update ticket status.'
      );
    } finally {
      setBusyTicketId(null);
    }
  };

  const handlePrintTicket = async (ticket: OrderTicket) => {
    try {
      const queued = await reprintOrderTicket({ ticket, printers });
      if (queued > 0) {
        notify('success', 'Sent to Printer', `Queued ${ticket.ticketNumber} on ${queued} station printer(s).`);
      } else {
        printLinesViaBrowser({
          title: `${ticket.ticketNumber} - ${ticket.locationName}`,
          lines: buildTicketLinesFromTicket(ticket, '80mm'),
          width: '80mm',
        });
      }
    } catch (err) {
      notify('error', 'Print Failed', err instanceof Error ? err.message : 'Unable to print ticket.');
    }
  };

  if (!kdsActive) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Kitchen & Bar Display (KDS)"
          subtitle="Live order tickets for Kitchen, Bar, and Prep stations."
          breadcrumb="Core / Kitchen & Bar Display"
        />
        <div className="api-glass-card p-8 max-w-lg mx-auto text-center space-y-3">
          <UtensilsCrossed className="w-10 h-10 text-amber-500 mx-auto" />
          <h2 className="text-base font-bold text-[#172033] dark:text-white">
            Restaurant KDS Module is Disabled
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            This workspace is currently in standard retail mode. An Owner or Admin can turn on the Restaurant &amp; Kitchen Display module inside System Settings.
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
        title="Kitchen & Bar Display"
        subtitle={`Live station tickets for ${activeBranch?.branchName || 'this branch'} · Late warning at ${warningMinutes}m`}
        breadcrumb="Core / Kitchen & Bar Display"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {tableMapActive && (
              <Link
                to="/table-map"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Table2 className="w-3.5 h-3.5 text-emerald-600" />
                Table Map
              </Link>
            )}
            <button
              type="button"
              onClick={() => setShowAllDay((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                showAllDay
                  ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                  : 'border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-slate-700 dark:text-slate-200'
              }`}
            >
              <Flame className="w-3.5 h-3.5" />
              All-Day ({allDaySummary.reduce((s, i) => s + i.qty, 0)})
            </button>
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs font-semibold text-slate-700 dark:text-slate-200"
              title="Toggle new order chime sound"
            >
              {soundEnabled ? (
                <>
                  <Bell className="w-3.5 h-3.5 text-emerald-500" />
                  Sound On
                </>
              ) : (
                <>
                  <BellOff className="w-3.5 h-3.5 text-slate-400" />
                  Muted
                </>
              )}
            </button>
          </div>
        }
      />

      {/* Station Filter + Status Tabs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(isOwnerOrAdmin || stationTabs.length > 1) && (
            <button
              type="button"
              onClick={() => setSelectedLocationId('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                selectedLocationId === 'all'
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              All Permitted Stations
            </button>
          )}
          {stationTabs.map((loc) => (
            <button
              key={loc.locationId}
              type="button"
              onClick={() => setSelectedLocationId(loc.locationId)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                selectedLocationId === loc.locationId
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {loc.stationType === 'bar' ? (
                <Wine className="w-3.5 h-3.5" />
              ) : (
                <ChefHat className="w-3.5 h-3.5" />
              )}
              {loc.name}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] p-1 self-start">
          {([
            { id: 'active', label: `Active (${counts.active})` },
            { id: 'ready', label: `Ready (${counts.ready})` },
            { id: 'done', label: `Served / Void (${counts.done})` },
            { id: 'all', label: 'All Today' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStatusTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                statusTab === t.id
                  ? 'bg-[#172033] dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* All-Day Summary Strip */}
      {showAllDay && allDaySummary.length > 0 && (
        <div className="bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300 mb-2">
            All-Day Active Item Summary
          </div>
          <div className="flex flex-wrap gap-2">
            {allDaySummary.map((row) => (
              <div
                key={`${row.name}-${row.unit}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/60 text-xs"
              >
                <span className="font-mono font-bold text-amber-700 dark:text-amber-400">
                  {row.qty}×
                </span>
                <span className="font-medium text-[#172033] dark:text-slate-100">
                  {row.name}
                  {row.unit ? ` (${row.unit})` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tickets Grid */}
      {filteredTickets.length === 0 ? (
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-2xl p-12 text-center space-y-2">
          <Volume2 className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
          <p className="text-sm font-bold text-[#172033] dark:text-white">
            All caught up!
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            New Kitchen &amp; Bar orders from POS will appear here automatically in real time.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
          {filteredTickets.map((ticket) => {
            const createdMs = getTicketTimestampMs(ticket.createdAt) || nowMs;
            const elapsedMs = nowMs - createdMs;
            const elapsedMin = elapsedMs / 60_000;
            const isVoid = ticket.ticketType === 'void' || ticket.status === 'cancelled';
            const isLate = !isVoid && ticket.status !== 'served' && elapsedMin >= warningMinutes;
            const isWarn = !isVoid && ticket.status !== 'served' && !isLate && elapsedMin >= warningMinutes * 0.7;

            const headerClass = isVoid
              ? 'bg-rose-600 text-white'
              : ticket.status === 'ready'
                ? 'bg-emerald-600 text-white'
                : isLate
                  ? 'bg-rose-500 text-white'
                  : isWarn
                    ? 'bg-amber-500 text-white'
                    : ticket.status === 'preparing'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#172033] dark:bg-slate-800 text-white';

            return (
              <div
                key={ticket.ticketId}
                className={`flex flex-col rounded-2xl overflow-hidden bg-white dark:bg-[#111C2E] border shadow-xs ${
                  isVoid || isLate
                    ? 'border-rose-400 dark:border-rose-700'
                    : isWarn
                      ? 'border-amber-400 dark:border-amber-700'
                      : 'border-[#E2E8F0] dark:border-slate-700'
                }`}
              >
                {/* Ticket Header */}
                <div className={`px-4 py-3 ${headerClass}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-base font-black font-mono tracking-tight">
                          {isVoid ? `VOID ${ticket.ticketNumber}` : ticket.ticketNumber}
                        </span>
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-white/20">
                          {ticket.locationName || getStationTypeLabel(ticket.stationType)}
                        </span>
                      </div>
                      <p className="text-[11px] opacity-90 mt-0.5 font-medium">
                        {getOrderTypeLabel(ticket.orderType)}
                        {ticket.tableNumber ? ` · TABLE ${ticket.tableNumber}` : ''}
                        {` · ${ticket.transactionNumber}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 text-xs font-mono font-bold bg-black/20 px-2 py-0.5 rounded-lg shrink-0">
                      <Clock className="w-3 h-3" />
                      {formatElapsed(elapsedMs)}
                    </div>
                  </div>
                </div>

                {/* Items List */}
                <div className="flex-1 p-4 space-y-2.5">
                  {ticket.orderNote && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs font-semibold text-amber-900 dark:text-amber-200">
                      Note: {ticket.orderNote}
                    </div>
                  )}

                  <ul className="divide-y divide-[#E2E8F0]/70 dark:divide-slate-800">
                    {ticket.items.map((item, idx) => (
                      <li key={`${item.productId}-${idx}`} className="py-2 first:pt-0 last:pb-0">
                        <div className="flex items-start gap-2.5">
                          <span
                            className={`text-sm font-black font-mono min-w-[2.2rem] px-1.5 py-0.5 rounded-md text-center ${
                              isVoid
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                : 'bg-slate-100 text-[#172033] dark:bg-slate-800 dark:text-white'
                            }`}
                          >
                            {item.quantity}×
                          </span>
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-sm font-bold leading-snug ${
                                isVoid
                                  ? 'line-through text-rose-600 dark:text-rose-400'
                                  : 'text-[#172033] dark:text-white'
                              }`}
                            >
                              {item.productName}
                              {item.unitCode ? (
                                <span className="ml-1 text-[11px] font-medium text-slate-400">
                                  ({item.unitCode})
                                </span>
                              ) : null}
                            </p>
                            {item.itemNote && (
                              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mt-0.5">
                                &rarr; {item.itemNote}
                              </p>
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Actions Footer */}
                <div className="px-3 py-2.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePrintTicket(ticket)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                    title="Reprint station ticket"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print
                  </button>

                  <div className="flex items-center gap-1.5">
                    {ticket.status === 'pending' && !isVoid && (
                      <button
                        type="button"
                        disabled={busyTicketId === ticket.ticketId}
                        onClick={() => void handleStatusChange(ticket, 'preparing')}
                        className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold disabled:opacity-50"
                      >
                        Start Preparing
                      </button>
                    )}
                    {ticket.status === 'preparing' && !isVoid && (
                      <button
                        type="button"
                        disabled={busyTicketId === ticket.ticketId}
                        onClick={() => void handleStatusChange(ticket, 'ready')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                      >
                        Mark Ready
                      </button>
                    )}
                    {ticket.status === 'ready' && !isVoid && (
                      <button
                        type="button"
                        disabled={busyTicketId === ticket.ticketId}
                        onClick={() => void handleStatusChange(ticket, 'served')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#172033] hover:bg-slate-800 dark:bg-emerald-600 text-white text-xs font-bold disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Bump / Served
                      </button>
                    )}
                    {ticket.status === 'served' && (
                      <button
                        type="button"
                        disabled={busyTicketId === ticket.ticketId}
                        onClick={() => void handleStatusChange(ticket, 'preparing')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Recall
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default KitchenDisplayPage;
