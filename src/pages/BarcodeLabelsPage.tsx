import React, { useMemo, useState } from 'react';
import { Barcode, Plus, Printer, Search, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { encodeBarcodeBars } from '../lib/extensionsStore';
import { formatMoney } from '../lib/money';

interface LabelQueueItem {
  productId: string;
  name: string;
  sku: string;
  barcode: string;
  priceMinor: number;
  copies: number;
}

function SvgBarcode({ value }: { value: string }) {
  const bars = useMemo(() => encodeBarcodeBars(value), [value]);
  const width = Math.max(120, bars.length * 1.4);
  return (
    <svg
      viewBox={`0 0 ${width} 38`}
      className="w-full h-9 text-slate-900"
      role="img"
      aria-label={`Barcode ${value}`}
    >
      {bars.map((on, idx) =>
        on ? (
          <rect
            key={idx}
            x={idx * 1.4}
            y={0}
            width={1.35}
            height={38}
            fill="currentColor"
          />
        ) : null
      )}
    </svg>
  );
}

export default function BarcodeLabelsPage() {
  const { organization } = useAuth();
  const { products } = useCoreData();
  const sym = organization?.currencySymbol || 'GH₵';

  const [search, setSearch] = useState('');
  const [layout, setLayout] = useState<'a4_3col' | 'a4_4col' | 'thermal_58'>('a4_3col');
  const [showName, setShowName] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [showSku, setShowSku] = useState(true);
  const [showBizName, setShowBizName] = useState(false);
  const [queue, setQueue] = useState<LabelQueueItem[]>([]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => p.status === 'active')
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.sku || '').toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [products, search]);

  const addProduct = (productId: string, copies = 1) => {
    const p = products.find((x) => x.productId === productId);
    if (!p) return;
    setQueue((prev) => {
      const idx = prev.findIndex((i) => i.productId === p.productId);
      if (idx >= 0) {
        return prev.map((item, i) => (i === idx ? { ...item, copies: Math.min(200, item.copies + copies) } : item));
      }
      return [
        ...prev,
        {
          productId: p.productId,
          name: p.name,
          sku: p.sku || '',
          barcode: p.barcode || p.sku || p.productId.slice(-8).toUpperCase(),
          priceMinor: p.sellingPriceMinor,
          copies: Math.max(1, copies),
        },
      ];
    });
  };

  const loadActiveBatch = () => {
    for (const p of products.filter((item) => item.status === 'active').slice(0, 20)) {
      addProduct(p.productId, 1);
    }
  };

  const expandedLabels = useMemo(() => {
    const list: Array<LabelQueueItem & { key: string }> = [];
    for (const item of queue) {
      for (let i = 0; i < item.copies; i++) {
        list.push({ ...item, key: `${item.productId}_${i}` });
      }
    }
    return list;
  }, [queue]);

  const gridClass =
    layout === 'thermal_58'
      ? 'grid grid-cols-1 max-w-[230px]'
      : layout === 'a4_4col'
        ? 'grid grid-cols-2 sm:grid-cols-4'
        : 'grid grid-cols-2 sm:grid-cols-3';

  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <PageHeader
          title="Barcode Labels"
          subtitle="Print barcode and price labels from your products."
          breadcrumb="Catalog & Stock / Barcode Labels"
          icon={<Barcode className="w-5 h-5" />}
          actions={
            <div className="flex flex-wrap gap-2">
              {products.some((p) => p.status === 'active') && (
                <button
                  type="button"
                  onClick={loadActiveBatch}
                  className="px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs font-semibold"
                >
                  Load Top 20 Active Products
                </button>
              )}
              <button
                type="button"
                disabled={expandedLabels.length === 0}
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" /> Print Labels ({expandedLabels.length})
              </button>
            </div>
          }
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 print:hidden">
        <div className="lg:col-span-5 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search catalog to add labels..."
              className="w-full pl-8 pr-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
            />
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {filteredProducts.map((p) => (
              <div key={p.productId} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-[#0F172A] dark:text-white truncate">{p.name}</p>
                  <p className="font-mono text-[11px] text-slate-500">
                    {p.barcode || p.sku || 'Auto'} · {formatMoney(p.sellingPriceMinor, sym)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => addProduct(p.productId, 1)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300 font-semibold shrink-0"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Label Options & Queue ({queue.length})</h3>
            <select
              value={layout}
              onChange={(e) => setLayout(e.target.value as 'a4_3col' | 'a4_4col' | 'thermal_58')}
              className="px-3 py-1.5 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
            >
              <option value="a4_3col">A4 Grid (3 columns)</option>
              <option value="a4_4col">A4 Dense (4 columns)</option>
              <option value="thermal_58">Thermal Roll (58mm)</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={showName} onChange={(e) => setShowName(e.target.checked)} className="accent-[#2563EB]" /> Product Name</label>
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} className="accent-[#2563EB]" /> Selling Price</label>
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={showSku} onChange={(e) => setShowSku(e.target.checked)} className="accent-[#2563EB]" /> SKU Code</label>
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={showBizName} onChange={(e) => setShowBizName(e.target.checked)} className="accent-[#2563EB]" /> Store Name</label>
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {queue.map((item) => (
              <div key={item.productId} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-[#0F172A] dark:text-white truncate">{item.name}</p>
                  <p className="font-mono text-[11px] text-slate-500">{item.barcode}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="text-slate-500">Qty</label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={item.copies}
                    onChange={(e) =>
                      setQueue((prev) =>
                        prev.map((q) =>
                          q.productId === item.productId
                            ? { ...q, copies: Math.max(1, Math.min(200, Number(e.target.value) || 1)) }
                            : q
                        )
                      )
                    }
                    className="w-16 px-2 py-1 font-mono text-center border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                  />
                  <button
                    type="button"
                    onClick={() => setQueue((prev) => prev.filter((q) => q.productId !== item.productId))}
                    className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {queue.length === 0 && (
              <p className="py-8 text-center text-slate-500">Add products from the left to preview & print labels.</p>
            )}
          </div>
        </div>
      </div>

      {/* Live Print Preview Sheet */}
      {expandedLabels.length > 0 && (
        <div className="bg-white p-4 rounded-xl border border-[#E2E8F0] print:border-0 print:p-0">
          <div className={`${gridClass} gap-3 print:gap-2`}>
            {expandedLabels.map((lbl) => (
              <div
                key={lbl.key}
                className="border border-dashed border-slate-300 rounded-lg p-2.5 text-center space-y-1 break-inside-avoid bg-white text-slate-900"
              >
                {showBizName && (
                  <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500 truncate">
                    {organization?.businessName}
                  </p>
                )}
                {showName && <p className="text-[11px] font-bold leading-tight truncate">{lbl.name}</p>}
                {showPrice && (
                  <p className="text-sm font-extrabold font-mono leading-tight">
                    {formatMoney(lbl.priceMinor, sym)}
                  </p>
                )}
                <SvgBarcode value={lbl.barcode} />
                <p className="text-[9px] font-mono tracking-widest text-slate-700">
                  {lbl.barcode} {showSku && lbl.sku && lbl.sku !== lbl.barcode ? `· ${lbl.sku}` : ''}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
