import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, RotateCcw, SlidersHorizontal, X, Zap } from 'lucide-react';
import {
  DEFAULT_SCANNER_CONFIG,
  SCANNER_SPEED_PRESETS,
  findProductByScanCode,
  parseScanInput,
  type ScannerInputConfig,
  type ScannerTerminatorMode,
} from '../lib/barcode';
import type { Product } from '../types/pos';

interface ScannerConfigModalProps {
  open: boolean;
  onClose: () => void;
  config: ScannerInputConfig;
  onSave: (next: ScannerInputConfig) => void;
  products: Product[];
  activeBranchId: string;
}

export function ScannerConfigModal({
  open,
  onClose,
  config,
  onSave,
  products,
  activeBranchId,
}: ScannerConfigModalProps) {
  const [draft, setDraft] = useState<ScannerInputConfig>(config);
  const [testRaw, setTestRaw] = useState('');
  const [testMetrics, setTestMetrics] = useState<{
    avgGapMs: number;
    maxGapMs: number;
    charCount: number;
    recommendedDelayMs: number;
  } | null>(null);
  const keyTimestampsRef = useRef<number[]>([]);

  useEffect(() => {
    if (open) {
      setDraft(config);
      setTestRaw('');
      setTestMetrics(null);
      keyTimestampsRef.current = [];
    }
  }, [open, config]);

  if (!open) return null;

  const parsedTest = parseScanInput(testRaw, draft);
  const matchedProduct = parsedTest.code
    ? findProductByScanCode(products, activeBranchId, parsedTest.code)
    : null;

  const handleTestKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === 'Tab') {
      if (e.key === 'Tab') e.preventDefault();
      const times = keyTimestampsRef.current;
      if (times.length >= 2) {
        const gaps: number[] = [];
        for (let i = 1; i < times.length; i++) {
          gaps.push(times[i] - times[i - 1]);
        }
        const avgGapMs = Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length);
        const maxGapMs = Math.max(...gaps);
        const recommendedDelayMs = Math.max(25, Math.min(250, Math.ceil((maxGapMs + 25) / 5) * 5));
        setTestMetrics({
          avgGapMs,
          maxGapMs,
          charCount: times.length,
          recommendedDelayMs,
        });
      }
      keyTimestampsRef.current = [];
      return;
    }
    if (e.key.length === 1) {
      keyTimestampsRef.current.push(performance.now());
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Barcode Scanner Input Configuration
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Tune prefix/suffix stripping, inter-keystroke burst delay, and auto-submit speed
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5"
            aria-label="Close scanner settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Speed Presets */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                Scanner Speed Optimization Presets
              </label>
              <button
                type="button"
                onClick={() => setDraft(DEFAULT_SCANNER_CONFIG)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Defaults
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {SCANNER_SPEED_PRESETS.map((preset) => {
                const isActive =
                  draft.interKeyDelayMs === preset.patch.interKeyDelayMs &&
                  draft.autoSubmitDelayMs === preset.patch.autoSubmitDelayMs &&
                  draft.terminatorKey === preset.patch.terminatorKey;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, ...preset.patch }))}
                    className={`text-left p-3 rounded-xl border transition-colors ${
 isActive
 ? 'border-[#2563EB] dark:border-blue-400 bg-[#EFF6FF] dark:bg-blue-950/40'
 : 'border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800'
 }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0F172A] dark:text-white">{preset.label}</span>
                      {isActive && <CheckCircle2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">{preset.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Prefix & Suffix Stripping */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Prefix to Strip (optional)
              </label>
              <input
                type="text"
                value={draft.prefixStrip}
                onChange={(e) => setDraft((prev) => ({ ...prev, prefixStrip: e.target.value }))}
                placeholder="e.g. ]C1, $, BC-"
                className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                Separate multiple prefixes with commas (e.g. <span className="font-mono">]C1, ]E0</span>).
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Suffix to Strip (optional)
              </label>
              <input
                type="text"
                value={draft.suffixStrip}
                onChange={(e) => setDraft((prev) => ({ ...prev, suffixStrip: e.target.value }))}
                placeholder="e.g. #, ;, !"
                className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                Stripped before lookup along with Enter/Tab/CR/LF.
              </p>
            </div>
          </div>

          {/* Delay & Timing Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Max Inter-Key Delay (ms)
                </label>
                <span className="text-xs font-mono tabular-nums font-bold text-[#2563EB] dark:text-blue-400">
                  {draft.interKeyDelayMs} ms
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={20}
                  max={250}
                  step={5}
                  value={draft.interKeyDelayMs}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      interKeyDelayMs: Number(e.target.value) || 75,
                    }))
                  }
                  className="flex-1 accent-[#2563EB]"
                />
                <input
                  type="number"
                  min={20}
                  max={300}
                  value={draft.interKeyDelayMs}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      interKeyDelayMs: Math.max(20, Math.min(300, Number(e.target.value) || 75)),
                    }))
                  }
                  className="w-16 px-2 py-1 text-xs font-mono tabular-nums border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl text-right focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                Lower values (25–50ms) isolate fast USB guns from manual typing; raise to 120–180ms for Bluetooth scanners.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Idle Auto-Flush Delay (ms)
                </label>
                <span className="text-xs font-mono tabular-nums font-bold text-[#0F172A] dark:text-slate-200">
                  {draft.autoSubmitDelayMs === 0 ? 'Disabled' : `${draft.autoSubmitDelayMs} ms`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={400}
                  step={10}
                  value={draft.autoSubmitDelayMs}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      autoSubmitDelayMs: Number(e.target.value) || 0,
                    }))
                  }
                  className="flex-1 accent-[#2563EB]"
                />
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={draft.autoSubmitDelayMs}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      autoSubmitDelayMs: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-16 px-2 py-1 text-xs font-mono tabular-nums border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl text-right focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                Auto-submits buffered scans after idle time if your scanner does not send a trailing Enter or Tab.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Terminator Key Mode
              </label>
              <select
                value={draft.terminatorKey}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    terminatorKey: e.target.value as ScannerTerminatorMode,
                  }))
                }
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="enter_or_tab">Enter or Tab (Recommended)</option>
                <option value="enter">Enter Key Only</option>
                <option value="tab">Tab Key Only</option>
                <option value="idle_only">Idle Timeout Only (No Terminator Key)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Minimum Barcode Length
              </label>
              <input
                type="number"
                min={1}
                max={16}
                value={draft.minScanLength}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    minScanLength: Math.max(1, Math.min(16, Number(e.target.value) || 3)),
                  }))
                }
                className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          {/* Behavior Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-3 border-t border-[#E2E8F0] dark:border-slate-800 text-xs">
            <label className="flex items-center gap-2.5 p-2.5 border border-[#E2E8F0] dark:border-slate-700 rounded-xl cursor-pointer hover:bg-[#F8FAFC]/60 dark:hover:bg-slate-800/70 transition-colors">
              <input
                type="checkbox"
                checked={draft.wedgeEnabled}
                onChange={(e) => setDraft((prev) => ({ ...prev, wedgeEnabled: e.target.checked }))}
                className="rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
              />
              <span className="font-medium text-[#0F172A] dark:text-slate-200">
                Enable global hardware auto-scan capture
              </span>
            </label>
            <label className="flex items-center gap-2.5 p-2.5 border border-[#E2E8F0] dark:border-slate-700 rounded-xl cursor-pointer hover:bg-[#F8FAFC]/60 dark:hover:bg-slate-800/70 transition-colors">
              <input
                type="checkbox"
                checked={draft.soundEnabled}
                onChange={(e) => setDraft((prev) => ({ ...prev, soundEnabled: e.target.checked }))}
                className="rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
              />
              <span className="font-medium text-[#0F172A] dark:text-slate-200">Play audio tone on scan result</span>
            </label>
            <label className="flex items-center gap-2.5 p-2.5 border border-[#E2E8F0] dark:border-slate-700 rounded-xl cursor-pointer hover:bg-[#F8FAFC]/60 dark:hover:bg-slate-800/70 transition-colors">
              <input
                type="checkbox"
                checked={draft.stripLeadingZeros}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, stripLeadingZeros: e.target.checked }))
                }
                className="rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
              />
              <span className="font-medium text-[#0F172A] dark:text-slate-200">
                Trim scanner-padded leading zeros
              </span>
            </label>
            <label className="flex items-center gap-2.5 p-2.5 border border-[#E2E8F0] dark:border-slate-700 rounded-xl cursor-pointer hover:bg-[#F8FAFC]/60 dark:hover:bg-slate-800/70 transition-colors">
              <input
                type="checkbox"
                checked={draft.autoFocusAfterScan}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, autoFocusAfterScan: e.target.checked }))
                }
                className="rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
              />
              <span className="font-medium text-[#0F172A] dark:text-slate-200">
                Keep barcode input focused after actions
              </span>
            </label>
          </div>

          {/* Live Calibration & Prefix/Suffix Preview */}
          <div className="p-3.5 rounded-2xl bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                <Zap className="w-3.5 h-3.5 text-amber-500" />
                Live Scanner Timing &amp; Output Test
              </span>
              {testRaw && (
                <button
                  type="button"
                  onClick={() => {
                    setTestRaw('');
                    setTestMetrics(null);
                    keyTimestampsRef.current = [];
                  }}
                  className="text-[11px] text-slate-600 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-slate-200"
                >
                  Clear Test
                </button>
              )}
            </div>
            <input
              type="text"
              value={testRaw}
              onKeyDown={handleTestKeyDown}
              onChange={(e) => setTestRaw(e.target.value)}
              placeholder="Click here and scan a product barcode to measure keystroke speed and test prefix/suffix..."
              className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              <div className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-400 block">Normalized Output</span>
                <span className="font-mono font-semibold text-[#0F172A] dark:text-white break-all">
                  {parsedTest.code
                    ? `${parsedTest.quantity > 1 ? `${parsedTest.quantity}× ` : ''}${parsedTest.code}`
                    : '—'}
                </span>
              </div>
              <div className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-400 block">Matched Branch Product</span>
                <span
                  className={`font-medium block truncate ${
                    matchedProduct ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {matchedProduct ? `${matchedProduct.name} (${matchedProduct.sku})` : 'No active match'}
                </span>
              </div>
              <div className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <span className="text-slate-600 dark:text-slate-400 block">Measured Timing</span>
                  <span className="font-mono tabular-nums text-[#0F172A] dark:text-slate-200">
                    {testMetrics
                      ? `avg ${testMetrics.avgGapMs}ms · max ${testMetrics.maxGapMs}ms`
                      : 'Scan + Enter/Tab'}
                  </span>
                </div>
                {testMetrics && (
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        interKeyDelayMs: testMetrics.recommendedDelayMs,
                      }))
                    }
                    className="px-2 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors"
                  >
                    Use {testMetrics.recommendedDelayMs}ms
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors whitespace-nowrap"
          >
            Apply Scanner Settings
          </button>
        </div>
      </form>
    </div>
  );
}
