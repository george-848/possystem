import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Bell,
  BellRing,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  EyeOff,
  ShoppingBag,
} from 'lucide-react';
import { getBatchExpiryClassification, summarizeExpiringBatches } from '../lib/batchExpiry';
import type { BranchAlertSummary, BranchLowStockAlert } from '../lib/inventoryAlerts';
import { formatDateTime } from '../lib/money';
import { markNotificationRead } from '../services/auditService';
import type { AppNotification, StockBatch } from '../types/pos';
import { StatusBadge } from './ui/EnterprisePrimitives';

interface DashboardStockNotificationPanelProps {
  alerts: BranchLowStockAlert[];
  branchSummaries: BranchAlertSummary[];
  notifications: AppNotification[];
  expiringBatches?: StockBatch[];
  currentUid?: string;
  activeBranchId: string;
  multiBranch: boolean;
  canAdjustInventory: boolean;
  canCreatePurchase: boolean;
  lowStockNotificationsEnabled?: boolean;
  onSwitchBranch?: (branchId: string) => Promise<void>;
  compact?: boolean;
}

export function DashboardStockNotificationPanel({
  alerts,
  branchSummaries,
  notifications,
  expiringBatches = [],
  currentUid,
  activeBranchId,
  multiBranch,
  canAdjustInventory,
  canCreatePurchase,
  lowStockNotificationsEnabled = true,
  onSwitchBranch,
  compact = false,
}: DashboardStockNotificationPanelProps) {
  const navigate = useNavigate();
  const [selectedBranchFilter, setSelectedBranchFilter] = useState<string>('all');
  const [expanded, setExpanded] = useState<boolean>(!compact);
  const [showAllRows, setShowAllRows] = useState(false);
  const [dismissedSignature, setDismissedSignature] = useState<string>(() => {
    try {
      return sessionStorage.getItem('lb_dash_low_stock_dismissed_sig') || '';
    } catch {
      return '';
    }
  });
  const [markingAll, setMarkingAll] = useState(false);

  const alertSignature = useMemo(
    () =>
      alerts
        .map((a) => `${a.key}:${a.quantityAvailable}:${a.minimumThreshold}`)
        .join('|'),
    [alerts]
  );

  const unreadLowStockNotifs = useMemo(
    () =>
      notifications.filter(
        (n) =>
          n.type === 'low_stock' &&
          (!currentUid || !n.readBy?.includes(currentUid))
      ),
    [notifications, currentUid]
  );

  const counts = useMemo(() => {
    let outOfStock = 0;
    let belowMin = 0;
    let atMin = 0;
    for (const a of alerts) {
      if (a.severity === 'out_of_stock') outOfStock += 1;
      else if (a.severity === 'critical') belowMin += 1;
      else atMin += 1;
    }
    return { outOfStock, belowMin, atMin };
  }, [alerts]);

  const effectiveBranchFilter = useMemo(() => {
    if (!multiBranch) return activeBranchId;
    if (
      selectedBranchFilter !== 'all' &&
      !branchSummaries.some((b) => b.branchId === selectedBranchFilter)
    ) {
      return 'all';
    }
    return selectedBranchFilter;
  }, [multiBranch, activeBranchId, selectedBranchFilter, branchSummaries]);

  const visibleAlerts = useMemo(() => {
    if (effectiveBranchFilter === 'all') return alerts;
    return alerts.filter((a) => a.branchId === effectiveBranchFilter);
  }, [alerts, effectiveBranchFilter]);

  const targetReorderBranchId = useMemo(() => {
    if (effectiveBranchFilter !== 'all') return effectiveBranchFilter;
    if (alerts.some((a) => a.branchId === activeBranchId)) return activeBranchId;
    return alerts[0]?.branchId || activeBranchId;
  }, [effectiveBranchFilter, alerts, activeBranchId]);

  const reorderCandidateAlerts = useMemo(
    () => alerts.filter((a) => a.branchId === targetReorderBranchId),
    [alerts, targetReorderBranchId]
  );

  const handleCreateDraftPo = (subsetAlerts: BranchLowStockAlert[], branchId: string) => {
    const autoReorderItems = subsetAlerts.map((a) => ({
      productId: a.productId,
      quantity: Math.max(10, a.minimumThreshold * 2 - a.quantityAvailable),
    }));
    navigate('/purchases', {
      state: {
        autoReorderItems,
        branchId,
      },
    });
  };

  const isDismissedForCurrentState =
    Boolean(alertSignature) && dismissedSignature === alertSignature;

  const handleDismissUntilChange = () => {
    setDismissedSignature(alertSignature);
    try {
      sessionStorage.setItem('lb_dash_low_stock_dismissed_sig', alertSignature);
    } catch {
      // Ignore storage failures
    }
  };

  const handleRestoreDismissed = () => {
    setDismissedSignature('');
    try {
      sessionStorage.removeItem('lb_dash_low_stock_dismissed_sig');
    } catch {
      // Ignore storage failures
    }
  };

  const handleMarkAllLowStockRead = async () => {
    if (!currentUid || unreadLowStockNotifs.length === 0) return;
    setMarkingAll(true);
    try {
      await Promise.all(
        unreadLowStockNotifs.slice(0, 25).map((n) => markNotificationRead(n.notificationId, currentUid))
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const handleGoToBranchInventory = async (branchId: string) => {
    if (onSwitchBranch && branchId && branchId !== activeBranchId) {
      try {
        await onSwitchBranch(branchId);
      } catch {
        // Proceed with navigation even if branch switch fails
      }
    }
    navigate('/inventory');
  };

  const expiryStats = useMemo(
    () => summarizeExpiringBatches(expiringBatches),
    [expiringBatches]
  );
  const flaggedExpiryBatches = useMemo(
    () =>
      expiringBatches
        .filter((b) => {
          if (b.status !== 'active' || b.quantityRemaining <= 0) return false;
          const cls = getBatchExpiryClassification(b.expiryDate);
          return cls.health === 'expired' || cls.health === 'expiring_soon';
        })
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
    [expiringBatches]
  );

  // All stock levels healthy
  if (alerts.length === 0 && unreadLowStockNotifs.length === 0 && flaggedExpiryBatches.length === 0) {
    if (compact) return null;
    return (
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs">
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#16A34A] to-[#15803D] text-white shadow-sm shadow-emerald-600/20 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4" />
          </span>
          <div>
            <span className="font-semibold text-[#0F172A] dark:text-white">
              Inventory Alerts Clear
            </span>
            <span className="text-[#64748B] dark:text-slate-400 ml-2">
              All products across {multiBranch ? 'all branches' : 'this branch'} are above reorder thresholds.
            </span>
          </div>
        </div>
        {!lowStockNotificationsEnabled && (
          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
            Background alert logs paused in Settings
          </span>
        )}
      </div>
    );
  }

  if (alerts.length === 0 && unreadLowStockNotifs.length === 0 && flaggedExpiryBatches.length > 0) {
    return (
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] !border-amber-300 dark:!border-amber-800/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs">
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-white shadow-sm shadow-amber-500/20 flex items-center justify-center shrink-0">
            <CalendarClock className="w-4 h-4" />
          </span>
          <div>
            <span className="font-semibold text-[#0F172A] dark:text-white">
              Batch Pre-Expiry Alert
            </span>
            <span className="text-[#64748B] dark:text-slate-300 ml-2 tabular-nums">
              {expiryStats.expiredCount > 0 ? `${expiryStats.expiredCount} expired · ` : ''}
              {expiryStats.expiringSoonCount} batch(es) expiring within 30 days ({expiryStats.atRiskUnits} units).
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/inventory')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-white"
        >
          Inspect Batches <ArrowRight className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
        </button>
      </div>
    );
  }

  if (isDismissedForCurrentState) {
    return (
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] !border-amber-300 dark:!border-amber-800/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs text-[#0F172A] dark:text-slate-100">
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-white shadow-sm shadow-amber-500/20 flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" />
          </span>
          <span className="font-medium">
            {alerts.length} low-stock inventory alert(s) snoozed until stock quantities change.
          </span>
        </div>
        <button
          type="button"
          onClick={handleRestoreDismissed}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-white"
        >
          <Bell className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
          Show Alerts
        </button>
      </div>
    );
  }

  const hasOutOfStock = counts.outOfStock > 0;
  const displayedAlerts = showAllRows ? visibleAlerts : visibleAlerts.slice(0, compact ? 4 : 6);

  return (
    <section
      aria-label="Inventory alerts"
      className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden enterprise-fade-up"
    >
      <div
        className={`h-[3px] w-full bg-gradient-to-r ${
          hasOutOfStock
            ? 'from-[#DC2626] via-[#EF4444] to-[#F59E0B]'
            : 'from-[#D97706] via-[#F59E0B] to-[#FBBF24]'
        }`}
      />
      {/* Header Strip */}
      <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
              hasOutOfStock
                ? 'bg-gradient-to-br from-[#DC2626] to-[#B91C1C] text-white shadow-red-600/25'
                : 'bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-white shadow-amber-500/25'
            }`}
          >
            <BellRing className="w-4 h-4 enterprise-swing-bell" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[14px] font-semibold text-[#0F172A] dark:text-white">
                Inventory Alerts
              </h3>
              <StatusBadge tone={hasOutOfStock ? 'danger' : 'warning'}>
                {alerts.length} flagged
              </StatusBadge>
              {unreadLowStockNotifs.length > 0 && (
                <StatusBadge tone="neutral">{unreadLowStockNotifs.length} unread</StatusBadge>
              )}
            </div>
            <p className="text-[12px] text-[#64748B] dark:text-slate-400 tabular-nums mt-0.5">
              {counts.outOfStock > 0 && (
                <span className="font-semibold text-[#DC2626] dark:text-red-400">
                  {counts.outOfStock} out of stock
                </span>
              )}
              {counts.outOfStock > 0 && (counts.belowMin > 0 || counts.atMin > 0) && ' · '}
              {counts.belowMin > 0 && (
                <span className="font-semibold text-amber-700 dark:text-amber-300">
                  {counts.belowMin} below minimum
                </span>
              )}
              {counts.belowMin > 0 && counts.atMin > 0 && ' · '}
              {counts.atMin > 0 && <span>{counts.atMin} at minimum threshold</span>}
              {branchSummaries.length > 0 && multiBranch && (
                <span> across {branchSummaries.length} branch(es)</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {unreadLowStockNotifs.length > 0 && currentUid && (
            <button
              type="button"
              disabled={markingAll}
              onClick={() => void handleMarkAllLowStockRead()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" />
              {markingAll ? 'Acknowledging...' : 'Mark Read'}
            </button>
          )}
          <button
            type="button"
            onClick={handleDismissUntilChange}
            title="Hide banner until stock levels change"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-medium text-[#475569] dark:text-slate-300"
          >
            <EyeOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            Snooze
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                Collapse
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                View ({alerts.length})
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
          {multiBranch && branchSummaries.length > 0 && (
            <div className="px-4 py-2 bg-[#F8FAFC] dark:bg-slate-900/50 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-[#64748B] dark:text-slate-400 mr-1">
                Branch:
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedBranchFilter('all');
                  setShowAllRows(false);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
 effectiveBranchFilter === 'all'
 ? 'bg-[#2563EB] text-white'
 : 'bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[#64748B] dark:text-slate-300 hover:text-[#0F172A]'
 }`}
              >
                All ({alerts.length})
              </button>
              {branchSummaries.map((bs) => (
                <button
                  key={bs.branchId}
                  type="button"
                  onClick={() => {
                    setSelectedBranchFilter(bs.branchId);
                    setShowAllRows(false);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
 effectiveBranchFilter === bs.branchId
 ? 'bg-[#2563EB] text-white'
 : 'bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-200 hover:bg-[#F8FAFC]'
 }`}
                >
                  <span>{bs.branchName}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      effectiveBranchFilter === bs.branchId
                        ? 'text-blue-100'
                        : bs.outOfStockCount > 0
                          ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                          : 'text-amber-700 dark:text-amber-300 font-semibold'
                    }`}
                  >
                    ({bs.totalCount})
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Flagged Products List */}
          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {displayedAlerts.map((alert) => {
              const isOut = alert.severity === 'out_of_stock';
              const isCritical = alert.severity === 'critical';

              return (
                <div
                  key={alert.key}
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isOut
                          ? 'bg-[#DC2626]'
                          : isCritical
                            ? 'bg-[#F59E0B]'
                            : 'bg-amber-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-[13px] font-semibold text-[#0F172A] dark:text-white truncate">
                          {alert.productName}
                        </p>
                        <span className="text-[11px] font-mono text-[#64748B] dark:text-slate-400">
                          · {alert.sku}
                        </span>
                        <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                          · {alert.branchName}
                        </span>
                      </div>
                      <p className="text-[12px] text-[#64748B] dark:text-slate-400 tabular-nums">
                        {isOut
                          ? `Out of stock (${alert.quantityAvailable} ${alert.unit}) · Min threshold: ${alert.minimumThreshold} ${alert.unit}`
                          : isCritical
                            ? `${alert.deficit} ${alert.unit} below minimum (${alert.quantityAvailable} on hand vs min ${alert.minimumThreshold})`
                            : `At minimum threshold (${alert.quantityAvailable} ${alert.unit} remaining)`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 w-full sm:w-auto justify-between sm:justify-end">
                    <div className="text-left sm:text-right tabular-nums">
                      <p
                        className={`text-xs font-bold ${
                          isOut ? 'text-[#DC2626] dark:text-red-400' : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {alert.quantityAvailable} / {alert.minimumThreshold} {alert.unit}
                      </p>
                      <StatusBadge tone={isOut ? 'danger' : 'warning'} className="mt-0.5">
                        {isOut ? 'Out of Stock' : isCritical ? 'Below Min' : 'At Min'}
                      </StatusBadge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      {canAdjustInventory && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleGoToBranchInventory(alert.branchId)}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-white whitespace-nowrap"
                          >
                            Restock
                            <ArrowRight className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (onSwitchBranch && alert.branchId && alert.branchId !== activeBranchId) {
                                try {
                                  await onSwitchBranch(alert.branchId);
                                } catch {
                                  // Navigate anyway
                                }
                              }
                              navigate('/transfers');
                            }}
                            title="Transfer stock from another location or branch"
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1.5 text-xs font-semibold text-[#0D9488] dark:text-teal-400 whitespace-nowrap"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            Transfer
                          </button>
                        </>
                      )}
                      {canCreatePurchase && (
                        <button
                          type="button"
                          onClick={() => handleCreateDraftPo([alert], alert.branchId)}
                          title="Create Draft PO pre-filled with suggested reorder quantity"
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap"
                        >
                          <ShoppingBag className="w-3.5 h-3.5" />
                          Draft PO
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {(visibleAlerts.length > displayedAlerts.length ||
            showAllRows ||
            unreadLowStockNotifs.length > 0 ||
            canCreatePurchase) && (
            <div className="px-4 py-2.5 bg-[#F8FAFC] dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                {visibleAlerts.length > (compact ? 4 : 6) && (
                  <button
                    type="button"
                    onClick={() => setShowAllRows((v) => !v)}
                    className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                  >
                    {showAllRows
                      ? 'Show fewer alerts'
                      : `Show all ${visibleAlerts.length} flagged item(s)`}
                  </button>
                )}
                {unreadLowStockNotifs.length > 0 && (
                  <span className="text-[11px] text-[#64748B] dark:text-slate-400 inline-flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B]" />
                    Latest trigger: {unreadLowStockNotifs[0].title} ·{' '}
                    {formatDateTime(unreadLowStockNotifs[0].createdAt)}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3">
                {canCreatePurchase && (
                  <button
                    type="button"
                    onClick={() =>
                      reorderCandidateAlerts.length > 0
                        ? handleCreateDraftPo(reorderCandidateAlerts, targetReorderBranchId)
                        : navigate('/purchases')
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    {reorderCandidateAlerts.length > 0
                      ? `Create Draft PO (${reorderCandidateAlerts.length})`
                      : 'Create Draft PO'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => navigate('/inventory')}
                  className="inline-flex items-center gap-1 font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                >
                  Open Inventory <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {flaggedExpiryBatches.length > 0 && (
            <div className="px-4 py-2.5 bg-amber-50/70 dark:bg-amber-950/25 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                <CalendarClock className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                <span className="font-semibold">Batch Expiry Watch:</span>
                <span className="tabular-nums">
                  {expiryStats.expiredCount > 0 ? `${expiryStats.expiredCount} expired · ` : ''}
                  {expiryStats.expiringSoonCount} expiring ≤ 30d (
                  {flaggedExpiryBatches[0].productName} #{flaggedExpiryBatches[0].batchNumber})
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigate('/inventory')}
                className="inline-flex items-center gap-1 font-semibold text-[#2563EB] dark:text-blue-400 hover:underline shrink-0"
              >
                Manage Batches <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
