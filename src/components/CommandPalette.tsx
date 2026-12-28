import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CornerDownLeft,
  Lock,
  Search,
  ShoppingCart,
  Wallet,
  X,
} from 'lucide-react';
import { ROUTE_FEATURE_REQUIREMENTS } from '../lib/entitlements';
import type { RouteNavConfig } from '../lib/routeIcons';
import type { FeatureKey } from '../types/pos';

export interface CommandSearchResult {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  to: string;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  navItems: RouteNavConfig[];
  hasFeature: (feature: FeatureKey) => boolean;
  showLockedFeatures?: boolean;
  query: string;
  onQueryChange: (next: string) => void;
  dataResults: CommandSearchResult[];
  canOpenPos: boolean;
  canOpenCashRegister: boolean;
  onOpenHelp: () => void;
}

interface PaletteEntry {
  key: string;
  group: 'Quick Actions' | 'Pages & Modules' | 'Matching Records';
  title: string;
  subtitle: string;
  badge?: string;
  locked?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
  action: () => void;
}

export function CommandPalette({
  open,
  onClose,
  navItems,
  hasFeature,
  showLockedFeatures = true,
  query,
  onQueryChange,
  dataResults,
  canOpenPos,
  canOpenCashRegister,
  onOpenHelp,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteEntry[] = [];

    const quickActions: PaletteEntry[] = [];
    if (canOpenPos) {
      quickActions.push({
        key: 'qa-pos',
        group: 'Quick Actions',
        title: 'Open POS Terminal',
        subtitle: 'Start scanning products and ringing up a sale',
        badge: 'Action',
        icon: ShoppingCart,
        action: () => navigate('/pos'),
      });
    }
    if (canOpenCashRegister) {
      quickActions.push({
        key: 'qa-cash',
        group: 'Quick Actions',
        title: 'Cash Register & Shifts',
        subtitle: 'Open a shift, count drawer, or close out the day',
        badge: 'Action',
        icon: Wallet,
        action: () => navigate('/cash-register'),
      });
    }
    quickActions.push({
      key: 'qa-help',
      group: 'Quick Actions',
      title: 'Keyboard Shortcuts & Support',
      subtitle: 'View POS hotkeys and workspace quick reference',
      badge: 'Help',
      action: () => onOpenHelp(),
    });

    for (const item of quickActions) {
      if (
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q)
      ) {
        list.push(item);
      }
    }

    for (const item of navItems) {
      const req = ROUTE_FEATURE_REQUIREMENTS[item.to];
      const locked = Boolean(req && !hasFeature(req));
      if (locked && !showLockedFeatures) continue;
      if (
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.section.toLowerCase().includes(q) ||
        item.to.toLowerCase().includes(q)
      ) {
        list.push({
          key: `nav-${item.to}`,
          group: 'Pages & Modules',
          title: item.label,
          subtitle: item.section,
          badge: locked ? 'Locked' : undefined,
          locked,
          icon: item.icon,
          action: () => navigate(item.to),
        });
      }
    }

    if (q) {
      for (const r of dataResults) {
        list.push({
          key: `data-${r.type}-${r.id}`,
          group: 'Matching Records',
          title: r.title,
          subtitle: r.subtitle,
          badge: r.type,
          action: () => navigate(r.to),
        });
      }
    }

    return q ? list.slice(0, 24) : list.slice(0, 14);
  }, [query, navItems, hasFeature, showLockedFeatures, dataResults, canOpenPos, canOpenCashRegister, navigate, onOpenHelp]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (entries.length ? (prev + 1) % entries.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          entries.length ? (prev - 1 + entries.length) % entries.length : 0
        );
      } else if (e.key === 'Enter' && entries[activeIndex]) {
        e.preventDefault();
        const chosen = entries[activeIndex];
        onClose();
        onQueryChange('');
        chosen.action();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, entries, activeIndex, onClose, onQueryChange]);

  if (!open) return null;

  const grouped = new Map<PaletteEntry['group'], Array<{ entry: PaletteEntry; idx: number }>>();
  entries.forEach((entry, idx) => {
    const arr = grouped.get(entry.group) || [];
    arr.push({ entry, idx });
    grouped.set(entry.group, arr);
  });

  return (
    <div
      className="no-print fixed inset-0 z-[70] flex items-start justify-center bg-[#0F172A]/60 p-4 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className="w-full max-w-xl bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Jump to a page, product, receipt, customer, or action..."
            className="flex-1 bg-transparent text-sm text-[#0F172A] dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              aria-label="Clear search"
              className="p-1 rounded-md text-slate-400 hover:text-[#0F172A] dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-[#F8FAFC] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[10px] font-mono text-slate-500 dark:text-slate-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto py-2">
          {entries.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No pages, actions, or records match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            Array.from(grouped.entries()).map(([groupName, groupItems]) => (
              <div key={groupName} className="mb-1.5 last:mb-0">
                <p className="px-4 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {groupName}
                </p>
                {groupItems.map(({ entry, idx }) => {
                  const Icon = entry.icon || ArrowRight;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onClose();
                        onQueryChange('');
                        entry.action();
                      }}
                      className={`w-full px-4 py-2 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EFF6FF] dark:bg-blue-950/50 text-[#0F172A] dark:text-white'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-[#F8FAFC] dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${
                            active
                              ? 'bg-white dark:bg-[#0B1320] border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-400'
                              : 'bg-[#F8FAFC] dark:bg-slate-800/70 border-[#E2E8F0] dark:border-slate-700 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate">{entry.title}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {entry.subtitle}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {entry.locked && (
                          <Lock className="w-3.5 h-3.5 text-amber-500" aria-label="Locked feature" />
                        )}
                        {entry.badge && !entry.locked && (
                          <span className="text-[10.5px] font-semibold text-[#2563EB] dark:text-blue-400">
                            {entry.badge}
                          </span>
                        )}
                        {active && (
                          <CornerDownLeft className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="px-4 py-2 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>Use ↑↓ to navigate, Enter to open</span>
          <span className="font-mono">Ctrl / Cmd + K</span>
        </div>
      </div>
    </div>
  );
}
