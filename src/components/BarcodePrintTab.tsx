import React, { useMemo, useState } from 'react';
import {
  Barcode,
  Check,
  Copy,
  Download,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import {
  BARCODE_FORMAT_OPTIONS,
  encodeBarcodeValue,
  generateBarcodeNumberForFormat,
  getBarcodeFormatOption,
  type BarcodeSymbology,
} from '../lib/barcodeGenerator';
import { formatMoney, toMinorUnits } from '../lib/money';
import {
  BarcodeLabelsSheet,
  BarcodeSvg,
  downloadBarcodeLabelsPdf,
  expandBarcodeLabels,
  type BarcodeLabelConfig,
  type BarcodeLabelItem,
  type BarcodeLabelLayout,
} from './BarcodeLabelSheet';
import { PrintOptionsModal } from './PrintOptionsModal';

type CodeSourceMode = 'prefer_barcode' | 'sku_only' | 'barcode_only';

export function BarcodePrintTab() {
  const { organization, activeBranchId } = useAuth();
  const { products, branchInventory } = useCoreData();
  const { notify } = useToast();

  const [search, setSearch] = useState('');
  const [codeSource, setCodeSource] = useState<CodeSourceMode>('prefer_barcode');
  const [symbology, setSymbology] = useState<BarcodeSymbology>('auto');
  const [layout, setLayout] = useState<BarcodeLabelLayout>('a4_3col');
  const [showBusinessName, setShowBusinessName] = useState(true);
  const [showProductName, setShowProductName] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [showCodeText, setShowCodeText] = useState(true);

  const [generatedCode, setGeneratedCode] = useState<string>(() =>
    generateBarcodeNumberForFormat('auto')
  );
  const [copiedGenerated, setCopiedGenerated] = useState(false);

  const [queue, setQueue] = useState<BarcodeLabelItem[]>([]);
  const [printOpen, setPrintOpen] = useState(false);

  // Custom one-off label fields
  const [customTitle, setCustomTitle] = useState('');
  const [customCode, setCustomCode] = useState('');
  const [customCodeIsAuto, setCustomCodeIsAuto] = useState(false);
  const [customPriceStr, setCustomPriceStr] = useState('0.00');
  const [customCopies, setCustomCopies] = useState('1');

  const sym = organization?.currencySymbol || 'GH₵';
  const activeFormatOption = useMemo(() => getBarcodeFormatOption(symbology), [symbology]);
  const generatedPreview = useMemo(
    () => encodeBarcodeValue(generatedCode, symbology),
    [generatedCode, symbology]
  );

  const branchPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of branchInventory) {
      if (inv.branchId === activeBranchId) {
        map.set(inv.productId, inv.sellingPriceMinor);
      }
    }
    return map;
  }, [branchInventory, activeBranchId]);

  const activeProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => isProductAvailableAtBranch(p, activeBranchId))
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
        );
      });
  }, [products, activeBranchId, search]);

  const resolveProductCode = (sku: string, barcode?: string): string => {
    if (codeSource === 'sku_only') return sku.trim();
    if (codeSource === 'barcode_only') return (barcode || '').trim();
    return (barcode || '').trim() || sku.trim();
  };

  const handleSymbologyChange = (nextFormat: BarcodeSymbology) => {
    setSymbology(nextFormat);
    const fresh = generateBarcodeNumberForFormat(nextFormat);
    setGeneratedCode(fresh);
    setCopiedGenerated(false);
    if (!customCode.trim() || customCodeIsAuto) {
      setCustomCode(fresh);
      setCustomCodeIsAuto(true);
    }
  };

  const handleRegenerateCode = () => {
    const fresh = generateBarcodeNumberForFormat(symbology);
    setGeneratedCode(fresh);
    setCopiedGenerated(false);
    if (!customCode.trim() || customCodeIsAuto) {
      setCustomCode(fresh);
      setCustomCodeIsAuto(true);
    }
  };

  const handleCopyGenerated = async () => {
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopiedGenerated(true);
      notify('success', 'Code Copied', `Copied ${generatedCode} to clipboard.`);
      window.setTimeout(() => setCopiedGenerated(false), 1600);
    } catch {
      notify('info', 'Generated Code', generatedCode);
    }
  };

  const handleQueueGeneratedSample = () => {
    const fresh = generatedCode.trim() || generateBarcodeNumberForFormat(symbology);
    const nextLabel = `${activeFormatOption.shortLabel} Label`;
    setQueue((prev) => {
      const existing = prev.find((item) => item.code === fresh);
      if (existing) {
        return prev.map((item) =>
          item.code === fresh ? { ...item, copies: Math.min(100, item.copies + 1) } : item
        );
      }
      return [
        {
          id: `gen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          productName: customTitle.trim() || nextLabel,
          code: fresh,
          sku: fresh,
          priceMinor: Math.max(0, toMinorUnits(customPriceStr)),
          copies: 1,
        },
        ...prev,
      ];
    });
    notify('success', 'Label Added', `Queued ${fresh} (${activeFormatOption.shortLabel}).`);
  };

  const addProductToQueue = (productId: string, useGeneratedIfMissing = false) => {
    const prod = products.find((p) => p.productId === productId);
    if (!prod) return;
    let code = resolveProductCode(prod.sku, prod.barcode);
    if (!code && useGeneratedIfMissing) {
      code = generateBarcodeNumberForFormat(symbology, { seed: prod.sku || prod.productId });
    }
    if (!code) {
      notify('error', 'Missing Barcode', `${prod.name} does not have a product barcode set.`);
      return;
    }

    const priceMinor = branchPriceMap.get(prod.productId) ?? prod.sellingPriceMinor;
    setQueue((prev) => {
      const existing = prev.find((item) => item.id === prod.productId);
      if (existing) {
        return prev.map((item) =>
          item.id === prod.productId
            ? { ...item, code, priceMinor, copies: Math.min(100, item.copies + 1) }
            : item
        );
      }
      return [
        {
          id: prod.productId,
          productName: prod.name,
          code,
          sku: prod.sku,
          priceMinor,
          copies: 1,
        },
        ...prev,
      ];
    });
  };

  const handleAddVisible = () => {
    const nextAdditions: BarcodeLabelItem[] = [];
    const existingIds = new Set(queue.map((q) => q.id));

    for (const prod of activeProducts.slice(0, 40)) {
      if (existingIds.has(prod.productId)) continue;
      const code = resolveProductCode(prod.sku, prod.barcode);
      if (!code) continue;
      nextAdditions.push({
        id: prod.productId,
        productName: prod.name,
        code,
        sku: prod.sku,
        priceMinor: branchPriceMap.get(prod.productId) ?? prod.sellingPriceMinor,
        copies: 1,
      });
    }

    if (nextAdditions.length === 0) {
      notify('info', 'No Labels Added', 'Visible products are already queued or lack codes.');
      return;
    }

    setQueue((prev) => [...nextAdditions, ...prev]);
    notify('success', 'Labels Queued', `Added ${nextAdditions.length} product label(s) to queue.`);
  };

  const handleAddCustomLabel = (e: React.FormEvent) => {
    e.preventDefault();
    const code = customCode.trim() || generateBarcodeNumberForFormat(symbology);
    if (!code) return;
    const copies = Math.max(1, Math.min(100, Number.parseInt(customCopies || '1', 10) || 1));
    const title = customTitle.trim() || code;
    const priceMinor = Math.max(0, toMinorUnits(customPriceStr));

    setQueue((prev) => [
      {
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        productName: title,
        code,
        sku: code,
        priceMinor,
        copies,
      },
      ...prev,
    ]);
    setCustomTitle('');
    setCustomCode('');
    setCustomCodeIsAuto(false);
    setCustomCopies('1');
  };

  const labelConfig: BarcodeLabelConfig = {
    symbology,
    layout,
    showBusinessName,
    showProductName,
    showPrice,
    showCodeText,
  };

  const totalLabelCount = useMemo(() => expandBarcodeLabels(queue).length, [queue]);

  const handleDownloadPdf = () => {
    if (queue.length === 0) {
      notify('info', 'No Labels Queued', 'Add at least one item to generate a label PDF.');
      return;
    }
    void downloadBarcodeLabelsPdf({
      organization,
      items: queue,
      config: labelConfig,
    });
    notify(
      'success',
      'Label PDF Downloaded',
      `Saved ${totalLabelCount} ${activeFormatOption.shortLabel} label(s) as PDF.`
    );
  };

  const handleOpenPrint = () => {
    if (queue.length === 0) {
      notify('info', 'No Labels Queued', 'Add at least one item before opening the print dialog.');
      return;
    }
    setPrintOpen(true);
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Catalog Selection, Format Number Generator & Custom Code */}
        <div className="xl:col-span-5 space-y-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 rounded-lg shrink-0">
                  {symbology === 'qr' ? (
                    <QrCode className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                  ) : (
                    <Barcode className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                  )}
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  1. Select Products &amp; Format
                </h3>
              </div>
              <button
                type="button"
                onClick={handleAddVisible}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 text-xs font-semibold text-[#2563EB] dark:text-blue-300"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Visible
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Code Source
                </label>
                <select
                  value={codeSource}
                  onChange={(e) => setCodeSource(e.target.value as CodeSourceMode)}
                  className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="prefer_barcode">Barcode (Fallback SKU)</option>
                  <option value="sku_only">SKU Only</option>
                  <option value="barcode_only">Barcode Only</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Barcode Format
                </label>
                <select
                  value={symbology}
                  onChange={(e) => handleSymbologyChange(e.target.value as BarcodeSymbology)}
                  className="w-full px-2.5 py-2 text-xs font-medium border border-[#CBD5E1] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  {BARCODE_FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Instant Generated Barcode / QR Preview for Selected Format */}
            <div className="rounded-xl border border-[#BFDBFE]/80 dark:border-blue-900/60 bg-[#F4F8FF] dark:bg-blue-950/25 p-3 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-[#1E3352] dark:text-blue-200 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
                    Generated {activeFormatOption.shortLabel}
                    <span className="font-mono text-[10px] font-semibold text-[#2563EB] dark:text-blue-300">
                      ({generatedPreview.displayValue.length} chars)
                    </span>
                  </p>
                  <p className="text-[10.5px] text-slate-600 dark:text-slate-400 leading-snug mt-0.5">
                    {activeFormatOption.hint}
                  </p>
                </div>
              </div>

              <div className="rounded-lg bg-white border border-[#DCE4F0] dark:border-slate-700 p-2.5 flex flex-col items-center justify-center gap-1.5">
                <BarcodeSvg
                  key={`${symbology}_${generatedCode}`}
                  value={generatedCode}
                  symbology={symbology}
                  className={symbology === 'qr' ? 'w-20 h-20' : 'w-full max-w-[260px] h-12'}
                />
                <span className="font-mono text-xs font-bold tracking-wider text-slate-900 tabular-nums select-all">
                  {generatedPreview.displayValue}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleRegenerateCode}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-[#0F172A] dark:text-slate-100 text-[11px] font-semibold transition-colors"
                >
                  <RefreshCw className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />
                  Generate New
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyGenerated()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-[#0F172A] dark:text-slate-100 text-[11px] font-semibold transition-colors"
                >
                  {copiedGenerated ? (
                    <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                  )}
                  {copiedGenerated ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={handleQueueGeneratedSample}
                  className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold transition-colors shadow-2xs"
                >
                  <Plus className="w-3 h-3" />
                  Queue Label
                </button>
              </div>
            </div>

            <div className="relative group">
              <Search className="w-4 h-4 text-slate-400 group-focus-within:text-[#2563EB] dark:group-focus-within:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2 transition-colors" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search active products by name, SKU, or barcode..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800 border border-[#E2E8F0] dark:border-slate-800 rounded-xl bg-white/70 dark:bg-[#0B1320]/60">
              {activeProducts.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No active products match your search.
                </p>
              ) : (
                activeProducts.map((p) => {
                  const resolvedCode = resolveProductCode(p.sku, p.barcode);
                  const queued = queue.find((item) => item.id === p.productId);
                  const price = branchPriceMap.get(p.productId) ?? p.sellingPriceMinor;
                  return (
                    <div
                      key={p.productId}
                      className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-100 truncate">
                          {p.name}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          {resolvedCode || 'No code'} · {formatMoney(price, sym)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => addProductToQueue(p.productId, !resolvedCode)}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                        title={
                          resolvedCode
                            ? `Queue ${p.name}`
                            : `Generate a ${activeFormatOption.shortLabel} code and queue ${p.name}`
                        }
                      >
                        <Plus className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />
                        {queued
                          ? `Queued (${queued.copies})`
                          : resolvedCode
                            ? 'Add'
                            : 'Gen & Add'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Custom / Ad-hoc Barcode or QR Label Generator */}
          <form
            onSubmit={handleAddCustomLabel}
            className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-2.5">
              <h3 className="text-xs font-bold text-[#0F172A] dark:text-white">
                Custom Shelf / Ad-Hoc {symbology === 'qr' ? 'QR' : 'Barcode'} Label
              </h3>
              <button
                type="button"
                onClick={() => {
                  const fresh = generateBarcodeNumberForFormat(symbology);
                  setCustomCode(fresh);
                  setCustomCodeIsAuto(true);
                  setGeneratedCode(fresh);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
              >
                <Sparkles className="w-3 h-3" />
                Generate {activeFormatOption.shortLabel}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Label Title
                </label>
                <input
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="e.g., Bottled Water 500ml"
                  className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  {symbology === 'qr' ? 'QR Value / URL *' : 'Barcode / SKU Value *'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={activeFormatOption.maxLength || 160}
                  value={customCode}
                  onChange={(e) => {
                    setCustomCode(e.target.value);
                    setCustomCodeIsAuto(false);
                  }}
                  placeholder={activeFormatOption.placeholder}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Price ({sym})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={customPriceStr}
                  onChange={(e) => setCustomPriceStr(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Copies
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={customCopies}
                  onChange={(e) => setCustomCopies(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Custom Label
              </button>
            </div>
          </form>
        </div>

        {/* Right: Label Layout, Queue & Live Preview */}
        <div className="xl:col-span-7 space-y-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  2. Label Layout &amp; Print Queue ({totalLabelCount} label
                  {totalLabelCount === 1 ? '' : 's'})
                </h3>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Format: <strong>{activeFormatOption.shortLabel}</strong> · Configure sticker layout and fields before printing or exporting a vector PDF
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {queue.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setQueue([])}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                >
                  <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                  Save PDF
                </button>
                <button
                  type="button"
                  onClick={handleOpenPrint}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Labels
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Sticker / Paper Layout
                </label>
                <select
                  value={layout}
                  onChange={(e) => setLayout(e.target.value as BarcodeLabelLayout)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="a4_3col">A4 Sheet — 3 Columns (24/page)</option>
                  <option value="a4_4col">A4 Sheet — 4 Columns (40/page)</option>
                  <option value="thermal_roll">Thermal Label Roll (50 × 30 mm)</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2 sm:pt-5 text-xs text-slate-700 dark:text-slate-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showBusinessName}
                    onChange={(e) => setShowBusinessName(e.target.checked)}
                    className="rounded border-[#E2E8F0] dark:border-slate-600 accent-[#2563EB]"
                  />
                  <span>Store Name</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showProductName}
                    onChange={(e) => setShowProductName(e.target.checked)}
                    className="rounded border-[#E2E8F0] dark:border-slate-600 accent-[#2563EB]"
                  />
                  <span>Product Name</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showCodeText}
                    onChange={(e) => setShowCodeText(e.target.checked)}
                    className="rounded border-[#E2E8F0] dark:border-slate-600 accent-[#2563EB]"
                  />
                  <span>Code Text</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showPrice}
                    onChange={(e) => setShowPrice(e.target.checked)}
                    className="rounded border-[#E2E8F0] dark:border-slate-600 accent-[#2563EB]"
                  />
                  <span>Price</span>
                </label>
              </div>
            </div>

            {/* Queued Items List */}
            {queue.length > 0 && (
              <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-52 overflow-y-auto bg-white/70 dark:bg-[#0B1320]/60">
                {queue.map((item) => {
                  const encoded = encodeBarcodeValue(item.code, symbology);
                  return (
                    <div
                      key={item.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#0F172A] dark:text-slate-100 truncate">
                          {item.productName}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {encoded.displayValue} · {encoded.format.replace(/_/g, '-')}
                          {encoded.warning ? (
                            <span className="text-amber-700 dark:text-amber-400">
                              {' '}
                              · {encoded.warning}
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400">
                          <span>Qty:</span>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={item.copies}
                            onChange={(e) => {
                              const nextQty = Math.max(
                                1,
                                Math.min(100, Number.parseInt(e.target.value || '1', 10) || 1)
                              );
                              setQueue((prev) =>
                                prev.map((row) =>
                                  row.id === item.id ? { ...row, copies: nextQty } : row
                                )
                              );
                            }}
                            className="w-14 px-2 py-1 text-right font-mono border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB]"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setQueue((prev) => prev.filter((row) => row.id !== item.id))
                          }
                          className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                          aria-label={`Remove ${item.productName}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Live Sticker Sheet Preview */}
            <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-2xl bg-[#F8FAFC] dark:bg-[#0B1320] p-3">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-2">
                Live Printable Label Preview ({activeFormatOption.shortLabel})
              </p>
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white max-h-[380px] overflow-y-auto shadow-xs">
                <BarcodeLabelsSheet
                  organization={organization}
                  items={queue}
                  config={labelConfig}
                  monochrome
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <PrintOptionsModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={{
          kind: 'barcode_labels',
          title: `${symbology === 'qr' ? 'QR' : 'Barcode'} Labels (${totalLabelCount})`,
          organizationName: organization?.businessName || 'Multi-Branch POS System',
          barcodeData: {
            organization,
            items: queue,
            config: labelConfig,
          },
        }}
      />
    </div>
  );
}
