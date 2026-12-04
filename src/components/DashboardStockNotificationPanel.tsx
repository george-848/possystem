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
      <div className="group api-glass-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 text-xs">
          <span className="w-8 h-8 rounded-xl bg-emerald-100 border border-emerald-300 dark:bg-emerald-950/70 dark:border-emerald-700/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4 hubnet-icon-swing" />
          </span>
          <div>
            <span className="font-semibold text-[#0F172A] dark:text-white">
              Inventory Threshold Monitor Active
            </span>
            <span className="text-slate-600 dark:text-slate-300 ml-2">
              All products across {multiBranch ? 'all branches' : 'this branch'} are above their minimum thresholds.
            </span>
          </div>
        </div>
        {!lowStockNotificationsEnabled && (
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
            Background alert logs paused in Settings
          </span>
        )}
      </div>
    );
  }

  if (alerts.length === 0 && unreadLowStockNotifs.length === 0 && flaggedExpiryBatches.length > 0) {
    return (
      <div className="group api-glass-card !border-amber-300 dark:!border-amber-700/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 text-xs">
          <span className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-300 dark:bg-amber-950/70 dark:border-amber-700/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
            <CalendarClock className="w-4 h-4 hubnet-icon-swing hubnet-icon-swing-idle" />
          </span>
          <div>
            <span className="font-semibold text-[#0F172A] dark:text-white">
              Batch Pre-Expiry Alert
            </span>
            <span className="text-slate-700 dark:text-slate-200 ml-2 tabular-nums">
              {expiryStats.expiredCount > 0 ? `${expiryStats.expiredCount} expired · ` : ''}
              {expiryStats.expiringSoonCount} batch(es) expiring within 30 days ({expiryStats.atRiskUnits} units).
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/inventory')}
          className="api-pill-btn px-3 py-1.5 text-xs font-semibold text-[#2546D0] dark:text-blue-300"
        >
          Inspect Batches <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
        </button>
      </div>
    );
  }

  if (isDismissedForCurrentState) {
    return (
      <div className="group api-glass-card !border-amber-300 dark:!border-amber-700/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 text-xs text-[#0F172A] dark:text-slate-100">
          <span className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-300 dark:bg-amber-950/70 dark:border-amber-700/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4 hubnet-icon-swing hubnet-icon-swing-idle" />
          </span>
          <span className="font-medium">
            {alerts.length} low-stock inventory alert(s) snoozed until stock quantities change.
          </span>
        </div>
        <button
          type="button"
          onClick={handleRestoreDismissed}
          className="api-pill-btn px-3 py-1.5 text-xs font-semibold text-[#2546D0] dark:text-blue-300"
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
      className={`api-glass-card overflow-hidden ${
        hasOutOfStock
          ? '!border-rose-300 dark:!border-rose-800/80'
          : '!border-amber-300 dark:!border-amber-800/80'
      }`}
    >
      {/* Notification Header Banner */}
      <div
        className={`group px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 ${
          hasOutOfStock
            ? 'bg-rose-100/80 dark:bg-rose-950/45 border-rose-300 dark:border-rose-800/70'
            : 'bg-amber-100/80 dark:bg-amber-950/45 border-amber-300 dark:border-amber-800/70'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-8 h-8 rounded-xl bg-white dark:bg-slate-900/80 border flex items-center justify-center shrink-0 shadow-xs ${
              hasOutOfStock
                ? 'border-rose-300 text-rose-700 dark:border-rose-700 dark:text-rose-300'
                : 'border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-300'
            }`}
          >
            <BellRing className="w-4 h-4 hubnet-icon-swing hubnet-icon-swing-idle" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13.5px] font-bold text-[#0F172A] dark:text-white font-display">
                Inventory Threshold Notifications
              </h3>
              <span
                className={`text-xs font-mono font-semibold tabular-nums ${
                  hasOutOfStock ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                · {alerts.length} flagged
              </span>
              {unreadLowStockNotifs.length > 0 && (
                <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                  · {unreadLowStockNotifs.length} unread
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums leading-snug">
              {counts.outOfStock > 0 && (
                <span className="font-semibold text-rose-600 dark:text-rose-400">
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
              className="api-pill-btn px-3 py-1 text-xs font-medium text-[#1E293B] dark:text-slate-100 disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 hubnet-icon-swing" />
              {markingAll ? 'Acknowledging...' : 'Mark Events Read'}
            </button>
          )}
          <button
            type="button"
            onClick={handleDismissUntilChange}
            title="Hide banner until stock levels change"
            className="api-pill-btn px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300"
          >
            <EyeOff className="w-3.5 h-3.5 hubnet-icon-swing" />
            Snooze
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="api-pill-btn px-3 py-1 text-xs font-semibold text-[#1E293B] dark:text-white"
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
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {/* Per-Branch Filter Strip */}
          {multiBranch && branchSummaries.length > 0 && (
            <div className="px-4 py-2 bg-[#EEF3FA] dark:bg-slate-900/60 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mr-1">
                Branch:
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedBranchFilter('all');
                  setShowAllRows(false);
                }}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  effectiveBranchFilter === 'all'
                    ? 'bg-[#2546D0] text-white shadow-xs'
                    : 'bg-white dark:bg-slate-800 border border-[#CBD8EA] dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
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
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    effectiveBranchFilter === bs.branchId
                      ? 'bg-[#2546D0] text-white shadow-xs'
                      : 'bg-white dark:bg-slate-800 border border-[#CBD8EA] dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>
                    {bs.branchCode} · {bs.branchName}
                  </span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      effectiveBranchFilter === bs.branchId
                        ? 'text-blue-100'
                        : bs.outOfStockCount > 0
                          ? 'text-rose-700 dark:text-rose-400 font-semibold'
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
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
            {displayedAlerts.map((alert) => {
              const isOut = alert.severity === 'out_of_stock';
              const isCritical = alert.severity === 'critical';

              return (
                <div
                  key={alert.key}
                  className={`px-4 py-2 flex flex-wrap items-center justify-between gap-2.5 ${
                    isOut
                      ? 'bg-rose-50/75 dark:bg-rose-950/25 hover:bg-rose-100/70 dark:hover:bg-rose-950/40'
                      : 'hover:bg-[#EEF3FA] dark:hover:bg-slate-800/50'
                  } transition-colors`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isOut
                          ? 'bg-rose-600'
                          : isCritical
                            ? 'bg-amber-600'
                            : 'bg-amber-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">
                          {alert.productName}
                        </p>
                        <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                          · {alert.sku}
                        </span>
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          · {alert.branchName} ({alert.branchCode})
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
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
                          isOut ? 'text-rose-700 dark:text-rose-400' : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {alert.quantityAvailable} / {alert.minimumThreshold} {alert.unit}
                      </p>
                      <p className="text-[11px] font-sans font-medium text-slate-600 dark:text-slate-300">
                        {isOut ? 'Out of Stock' : isCritical ? 'Below Min' : 'At Min'}
                      </p>
                    </div>

                    {canAdjustInventory && (
                      <button
                        type="button"
                        onClick={() => void handleGoToBranchInventory(alert.branchId)}
                        className="api-pill-btn px-3 py-1 text-xs font-semibold text-[#2546D0] dark:text-blue-300 whitespace-nowrap"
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
            <div className="px-4 py-2.5 bg-[#EEF3FA] dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                {visibleAlerts.length > (compact ? 4 : 6) && (
                  <button
                    type="button"
                    onClick={() => setShowAllRows((v) => !v)}
                    className="font-semibold text-[#2546D0] dark:text-blue-400 hover:underline"
                  >
                    {showAllRows
                      ? 'Show fewer alerts'
                      : `Show all ${visibleAlerts.length} flagged item(s)`}
                  </button>
                )}
                {unreadLowStockNotifs.length > 0 && (
                  <span className="text-[11px] text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 hubnet-icon-swing" />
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
                    className="inline-flex items-center gap-1 font-semibold text-[#0F172A] dark:text-slate-100 hover:text-[#2546D0] dark:hover:text-blue-400"
                  >
                    <ShoppingBag className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                    Create Purchase Order
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => navigate('/inventory')}
                  className="inline-flex items-center gap-1 font-semibold text-[#2546D0] dark:text-blue-400 hover:underline"
                >
                  Open Inventory <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
                </button>
              </div>
            </div>
          )}
          {/* Pre-Expiry Batch Alert Strip */}
          {flaggedExpiryBatches.length > 0 && (
            <div className="px-4 py-2 bg-amber-100/80 dark:bg-amber-950/35 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-950 dark:text-amber-200">
                <CalendarClock className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0 hubnet-icon-swing" />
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
                className="inline-flex items-center gap-1 font-semibold text-[#2546D0] dark:text-blue-400 hover:underline shrink-0"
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
