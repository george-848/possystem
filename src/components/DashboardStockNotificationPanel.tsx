import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  AlertTriangle,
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

  // All stock levels above threshold
  if (alerts.length === 0 && unreadLowStockNotifs.length === 0 && flaggedExpiryBatches.length === 0) {
    if (compact) return null;
    return (
      <div className="group bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="w-6 h-6 rounded-md bg-[#e8faf5] dark:bg-[#1d4a49] text-[#0b9b87] dark:text-[#8de0d0] border border-[#b8e8dc] dark:border-[#2e6b69] flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5 hubnet-icon-swing" />
          </span>
          <div>
            <span className="font-semibold text-emerald-950 dark:text-emerald-200">
              Inventory Threshold Monitor Active
            </span>
            <span className="text-emerald-800 dark:text-emerald-300/90 ml-2">
              All products across {multiBranch ? 'all branches' : 'this branch'} are above their minimum thresholds.
            </span>
          </div>
        </div>
        {!lowStockNotificationsEnabled && (
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Background alert logs paused in Settings
          </span>
        )}
      </div>
    );
  }

  if (alerts.length === 0 && unreadLowStockNotifs.length === 0 && flaggedExpiryBatches.length > 0) {
    return (
      <div className="group bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/90 dark:border-amber-900/60 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="w-6 h-6 rounded-md bg-[#fff6df] dark:bg-[#4b3b20] text-[#c47b00] dark:text-[#ffd77d] border border-[#efd58b] dark:border-[#785e32] flex items-center justify-center shrink-0">
            <CalendarClock className="w-3.5 h-3.5 hubnet-icon-swing" />
          </span>
          <div>
            <span className="font-semibold text-amber-950 dark:text-amber-200">
              Batch Pre-Expiry Alert
            </span>
            <span className="text-amber-800 dark:text-amber-300/90 ml-2 tabular-nums">
              {expiryStats.expiredCount > 0 ? `${expiryStats.expiredCount} expired · ` : ''}
              {expiryStats.expiringSoonCount} batch(es) expiring within 30 days ({expiryStats.atRiskUnits} units).
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/inventory')}
          className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline"
        >
          Inspect Batches <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
        </button>
      </div>
    );
  }

  if (isDismissedForCurrentState) {
    return (
      <div className="group bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-amber-950 dark:text-amber-200">
          <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 hubnet-icon-swing" />
          <span className="font-medium">
            {alerts.length} low-stock inventory alert(s) snoozed until stock quantities change.
          </span>
        </div>
        <button
          type="button"
          onClick={handleRestoreDismissed}
          className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline"
        >
          Show Alerts
        </button>
      </div>
    );
  }

  const hasOutOfStock = counts.outOfStock > 0;
  const displayedAlerts = showAllRows ? visibleAlerts : visibleAlerts.slice(0, compact ? 4 : 6);

  return (
    <motion.section
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      aria-label="Inventory threshold notifications"
      className={`hubnet-card overflow-hidden ${
        hasOutOfStock
          ? '!border-rose-200 dark:!border-rose-900/60'
          : '!border-amber-200 dark:!border-amber-900/60'
      }`}
    >
      {/* Notification Header Banner */}
      <div
        className={`group px-3.5 py-2 border-b flex flex-wrap items-center justify-between gap-2 ${
          hasOutOfStock
            ? 'bg-rose-50/55 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60'
            : 'bg-amber-50/55 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
              hasOutOfStock
                ? 'bg-rose-100/90 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-800'
                : 'bg-[#fff6df] dark:bg-[#4b3b20] text-[#c47b00] dark:text-[#ffd77d] border-[#efd58b] dark:border-[#785e32]'
            }`}
          >
            <BellRing className="w-3.5 h-3.5 hubnet-icon-swing" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] font-bold text-[#19324f] dark:text-[#e7eaf3] font-display">
                Inventory Threshold Notifications
              </h3>
              <span
                className={`text-xs font-mono font-semibold tabular-nums ${
                  hasOutOfStock ? 'text-rose-700 dark:text-rose-400' : 'text-amber-800 dark:text-amber-300'
                }`}
              >
                · {alerts.length} flagged
              </span>
              {unreadLowStockNotifs.length > 0 && (
                <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                  · {unreadLowStockNotifs.length} unread
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#7587a7] dark:text-[#aebbd0] tabular-nums leading-snug">
              {counts.outOfStock > 0 && (
                <span className="font-semibold text-rose-700 dark:text-rose-400">
                  {counts.outOfStock} out of stock
                </span>
              )}
              {counts.outOfStock > 0 && (counts.belowMin > 0 || counts.atMin > 0) && ' · '}
              {counts.belowMin > 0 && (
                <span className="font-semibold text-amber-800 dark:text-amber-300">
                  {counts.belowMin} below minimum
                </span>
              )}
              {counts.belowMin > 0 && counts.atMin > 0 && ' · '}
              {counts.atMin > 0 && (
                <span className="text-slate-700 dark:text-slate-300">{counts.atMin} at minimum threshold</span>
              )}
              {branchSummaries.length > 0 && multiBranch && (
                <span className="text-slate-500 dark:text-slate-400">
                  {' '}
                  across {branchSummaries.length} branch(es)
                </span>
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
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#304667] bg-white dark:bg-[#182544] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#202f50] disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 hubnet-icon-swing" />
              {markingAll ? 'Acknowledging...' : 'Mark Events Read'}
            </button>
          )}
          <button
            type="button"
            onClick={handleDismissUntilChange}
            title="Hide banner until stock levels change"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#304667] bg-white dark:bg-[#182544] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#202f50]"
          >
            <EyeOff className="w-3.5 h-3.5 hubnet-icon-swing" />
            Snooze
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#304667] bg-white dark:bg-[#182544] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#202f50]"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5 hubnet-icon-swing" />
                Collapse
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5 hubnet-icon-swing" />
                View ({alerts.length})
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="divide-y divide-slate-100 dark:divide-[#263257]">
          {/* Per-Branch Filter Strip */}
          {multiBranch && branchSummaries.length > 0 && (
            <div className="px-3.5 py-1.5 bg-slate-50/70 dark:bg-[#10193a]/70 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-[#7587a7] dark:text-[#aebbd0] mr-1">
                Branch:
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedBranchFilter('all');
                  setShowAllRows(false);
                }}
                className={`px-2 py-0.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  effectiveBranchFilter === 'all'
                    ? 'bg-[#3454d1] text-white'
                    : 'bg-white dark:bg-[#182544] border border-slate-200 dark:border-[#304667] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#202f50]'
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
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    effectiveBranchFilter === bs.branchId
                      ? 'bg-[#0b9b87] text-white'
                      : 'bg-white dark:bg-[#182544] border border-slate-200 dark:border-[#304667] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#202f50]'
                  }`}
                >
                  <span>
                    {bs.branchCode} · {bs.branchName}
                  </span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      effectiveBranchFilter === bs.branchId
                        ? 'text-emerald-100'
                        : bs.outOfStockCount > 0
                          ? 'text-rose-700 dark:text-rose-400 font-semibold'
                          : 'text-amber-800 dark:text-amber-300 font-semibold'
                    }`}
                  >
                    ({bs.totalCount})
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Flagged Products List */}
          <div className="divide-y divide-slate-100 dark:divide-[#263257]">
            {displayedAlerts.map((alert) => {
              const isOut = alert.severity === 'out_of_stock';
              const isCritical = alert.severity === 'critical';

              return (
                <div
                  key={alert.key}
                  className={`px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2.5 ${
                    isOut
                      ? 'bg-rose-50/35 dark:bg-rose-950/20 hover:bg-rose-50/60 dark:hover:bg-rose-950/35'
                      : 'hover:bg-amber-50/35 dark:hover:bg-[#202f50]'
                  } transition-colors`}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isOut
                          ? 'bg-rose-600'
                          : isCritical
                            ? 'bg-amber-500'
                            : 'bg-amber-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-xs font-semibold text-[#19324f] dark:text-[#e7eaf3] truncate">
                          {alert.productName}
                        </p>
                        <span className="text-[11px] font-mono text-[#7587a7] dark:text-[#aebbd0]">
                          · {alert.sku}
                        </span>
                        <span className="text-[11px] font-medium text-[#7587a7] dark:text-[#aebbd0]">
                          · {alert.branchName} ({alert.branchCode})
                        </span>
                      </div>
                      <p className="text-[11px] text-[#7587a7] dark:text-[#aebbd0] tabular-nums">
                        {isOut
                          ? `Out of stock (${alert.quantityAvailable} ${alert.unit}) · Defined minimum: ${alert.minimumThreshold} ${alert.unit}`
                          : isCritical
                            ? `${alert.deficit} ${alert.unit} below minimum threshold (${alert.quantityAvailable} on hand vs min ${alert.minimumThreshold})`
                            : `At minimum threshold (${alert.quantityAvailable} ${alert.unit} remaining)`}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-right font-mono tabular-nums">
                      <p
                        className={`text-xs font-bold ${
                          isOut ? 'text-rose-700 dark:text-rose-400' : 'text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {alert.quantityAvailable} / {alert.minimumThreshold} {alert.unit}
                      </p>
                      <p className="text-[11px] font-sans font-medium text-[#7587a7] dark:text-[#aebbd0]">
                        {isOut ? 'Out of Stock' : isCritical ? 'Below Min' : 'At Min'}
                      </p>
                    </div>

                    {canAdjustInventory && (
                      <button
                        type="button"
                        onClick={() => void handleGoToBranchInventory(alert.branchId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#304667] bg-white dark:bg-[#182544] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#202f50] whitespace-nowrap"
                      >
                        Restock
                        <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Footer Controls & Recent Push Events */}
          {(visibleAlerts.length > displayedAlerts.length ||
            showAllRows ||
            unreadLowStockNotifs.length > 0 ||
            canCreatePurchase) && (
            <div className="px-3.5 py-2 bg-slate-50/70 dark:bg-[#10193a]/70 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                {visibleAlerts.length > (compact ? 4 : 6) && (
                  <button
                    type="button"
                    onClick={() => setShowAllRows((v) => !v)}
                    className="font-semibold text-[#3454d1] dark:text-[#7f9cff] hover:underline"
                  >
                    {showAllRows
                      ? 'Show fewer alerts'
                      : `Show all ${visibleAlerts.length} flagged item(s)`}
                  </button>
                )}
                {unreadLowStockNotifs.length > 0 && (
                  <span className="text-[11px] text-[#7587a7] dark:text-[#aebbd0] inline-flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    Latest trigger: {unreadLowStockNotifs[0].title} ·{' '}
                    {formatDateTime(unreadLowStockNotifs[0].createdAt)}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3">
                {canCreatePurchase && (
                  <button
                    type="button"
                    onClick={() => navigate('/purchases')}
                    className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  >
                    <ShoppingBag className="w-3.5 h-3.5 text-[#3454d1] dark:text-[#7f9cff] hubnet-icon-swing" />
                    Create Purchase Order
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => navigate('/inventory')}
                  className="inline-flex items-center gap-1 font-semibold text-[#0b9b87] dark:text-[#8de0d0] hover:underline"
                >
                  Open Inventory <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
                </button>
              </div>
            </div>
          )}
          {/* Pre-Expiry Batch Alert Strip */}
          {flaggedExpiryBatches.length > 0 && (
            <div className="px-3.5 py-1.5 bg-amber-50/50 dark:bg-amber-950/25 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                <CalendarClock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="font-semibold">Batch Expiry Watch:</span>
                <span className="tabular-nums">
                  {expiryStats.expiredCount} expired · {expiryStats.expiringSoonCount} expiring ≤ 30d (
                  {flaggedExpiryBatches[0].productName} #{flaggedExpiryBatches[0].batchNumber})
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigate('/inventory')}
                className="inline-flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-300 hover:underline shrink-0"
              >
                Manage Batches <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
              </button>
            </div>
          )}
        </div>
      )}
    </motion.section>
  );
}
