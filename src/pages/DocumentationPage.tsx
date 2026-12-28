import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileDown,
  Image as ImageIcon,
  Keyboard,
  Layers,
  LayoutGrid,
  Lightbulb,
  Maximize2,
  Presentation,
  ShieldCheck,
  X,
} from 'lucide-react';
import { PageHeader } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  DOC_CHAPTERS,
  ITEM_CLASSIFICATION_CHEATSHEET,
  QUICK_SHORTCUTS,
  type DocChapter,
  type SnapshotRegion,
} from '../lib/documentationData';

const REGION_TONE_CLASSES: Record<SnapshotRegion['tone'], string> = {
  primary:
    'bg-[#2563EB] border-[#1D4ED8] text-white shadow-sm',
  success:
    'bg-[#16A34A] border-[#15803D] text-white shadow-sm',
  dark:
    'bg-[#0F172A] border-[#1E293B] text-white',
  warning:
    'bg-amber-50 border-amber-300 text-amber-950 dark:bg-amber-950/60 dark:border-amber-700/70 dark:text-amber-100',
  accent:
    'bg-blue-50 border-blue-200 text-blue-950 dark:bg-blue-950/50 dark:border-blue-800/70 dark:text-blue-100',
  surface:
    'bg-slate-100 border-slate-300 text-slate-900 dark:bg-slate-800/90 dark:border-slate-700 dark:text-slate-100',
  neutral:
    'bg-white border-slate-200 text-slate-900 dark:bg-[#111C2D] dark:border-slate-700 dark:text-slate-100',
};

const REGION_SUBTEXT_CLASSES: Record<SnapshotRegion['tone'], string> = {
  primary: 'text-blue-100',
  success: 'text-emerald-100',
  dark: 'text-slate-300',
  warning: 'text-amber-800 dark:text-amber-200',
  accent: 'text-blue-800 dark:text-blue-200',
  surface: 'text-slate-600 dark:text-slate-300',
  neutral: 'text-slate-600 dark:text-slate-300',
};

const UOM_EXAMPLES = [
  {
    product: 'Bottled Drinks',
    base: 'Bottle (BTL)',
    conversions: '1 Pack = 6 BTL  •  1 Carton = 24 BTL',
  },
  {
    product: 'Paracetamol',
    base: 'Tablet (TAB)',
    conversions: '1 Strip = 10 TAB  •  1 Box = 100 TAB',
  },
  {
    product: 'Granulated Sugar',
    base: 'Kilogram (KG)',
    conversions: '1 Bag = 50 KG  •  Decimal Qty Allowed (e.g. 0.5 KG)',
  },
  {
    product: 'Cooking Oil',
    base: 'Litre (LTR)',
    conversions: '1 Jerrycan = 25 LTR  •  500 ML = 0.5 LTR',
  },
];

export function DocumentationPage() {
  const { organization } = useAuth();
  const { notify } = useToast();
  const [activeTabIndex, setActiveTabIndex] = useState(0); // 0..7 = chapters, 8 = Quick Reference
  const [hoveredCallout, setHoveredCallout] = useState<number | null>(null);
  const [snapshotViewMode, setSnapshotViewMode] = useState<'image' | 'wireframe'>('image');
  const [showPins, setShowPins] = useState(true);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [exportingPptx, setExportingPptx] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const isQuickRef = activeTabIndex === DOC_CHAPTERS.length;
  const activeChapter: DocChapter | null = isQuickRef
    ? null
    : DOC_CHAPTERS[activeTabIndex] || DOC_CHAPTERS[0];

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen]);

  const handleDownloadPptx = async () => {
    setExportingPptx(true);
    try {
      const { downloadDocumentationPptx } = await import('../lib/documentationExport');
      const fileName = await downloadDocumentationPptx({
        organizationName: organization?.businessName,
        fileNameBase: `${organization?.businessName || 'SkymaxPOS'}_Operations_Guide`,
      });
      notify(
        'success',
        'PowerPoint Deck Downloaded',
        `${fileName} (10 slides with UI snapshots) saved to your downloads folder.`
      );
    } catch (err) {
      notify(
        'error',
        'Export Failed',
        err instanceof Error ? err.message : 'Unable to generate PowerPoint presentation.'
      );
    } finally {
      setExportingPptx(false);
    }
  };

  const handleDownloadPdf = async () => {
    setExportingPdf(true);
    try {
      const { downloadDocumentationPdf } = await import('../lib/documentationExport');
      const fileName = await downloadDocumentationPdf({
        organizationName: organization?.businessName,
        fileNameBase: `${organization?.businessName || 'SkymaxPOS'}_Operations_Guide`,
      });
      notify(
        'success',
        'PDF Manual Downloaded',
        `${fileName} (10 landscape pages with UI snapshots) saved to your downloads folder.`
      );
    } catch (err) {
      notify(
        'error',
        'Export Failed',
        err instanceof Error ? err.message : 'Unable to generate PDF manual.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumb="Help & Training"
        title="User Guide"
        subtitle="Step-by-step guides with screenshots. Download as PDF or PowerPoint."
        icon={<BookOpen className="w-5 h-5" />}
        iconTone="blue"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPptx}
              disabled={exportingPptx}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap shadow-xs"
            >
              <Presentation className="w-4 h-4 shrink-0" />
              {exportingPptx ? 'Building PPTX...' : 'Download PowerPoint (.pptx)'}
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={exportingPdf}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 disabled:opacity-60 text-xs font-semibold transition-colors whitespace-nowrap shadow-xs"
            >
              <FileDown className="w-4 h-4 shrink-0" />
              {exportingPdf ? 'Building PDF...' : 'Download PDF Manual (.pdf)'}
            </button>
          </div>
        }
      />

      {/* Ready Static Downloads Strip */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="text-xs text-slate-600 dark:text-slate-300">
          <span className="font-semibold text-[#0F172A] dark:text-white">
            10-Page Illustrated Training Pack
          </span>
          <span className="mx-2 text-slate-300 dark:text-slate-600">|</span>
          <span>
            Custom-branded with {organization?.businessName || 'your organization'} when exported above, or grab standard copies:
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs font-semibold shrink-0">
          <a
            href="/downloads/SkymaxPOS_Operations_Guide.pptx"
            download="SkymaxPOS_Operations_Guide.pptx"
            className="inline-flex items-center gap-1.5 text-[#2563EB] hover:text-[#1D4ED8] dark:text-blue-400 dark:hover:text-blue-300 underline underline-offset-2 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Direct .pptx File
          </a>
          <span className="text-slate-300 dark:text-slate-700">|</span>
          <a
            href="/downloads/SkymaxPOS_Operations_Guide.pdf"
            download="SkymaxPOS_Operations_Guide.pdf"
            className="inline-flex items-center gap-1.5 text-slate-800 hover:text-slate-950 dark:text-slate-200 dark:hover:text-white underline underline-offset-2 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Direct .pdf File
          </a>
        </div>
      </div>

      {/* Chapter Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {DOC_CHAPTERS.map((chapter, idx) => {
          const active = activeTabIndex === idx;
          return (
            <button
              key={chapter.id}
              type="button"
              onClick={() => {
                setActiveTabIndex(idx);
                setHoveredCallout(null);
              }}
              className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#0F172A] text-white border-[#0F172A] dark:bg-blue-600 dark:border-blue-500'
                  : 'bg-white dark:bg-[#111C2D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {chapter.chapterNumber}. {chapter.shortLabel}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => {
            setActiveTabIndex(DOC_CHAPTERS.length);
            setHoveredCallout(null);
          }}
          className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
            isQuickRef
              ? 'bg-[#0F172A] text-white border-[#0F172A] dark:bg-blue-600 dark:border-blue-500'
              : 'bg-white dark:bg-[#111C2D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          09. Quick Reference
        </button>
      </div>

      {/* Main Content */}
      {activeChapter && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left Column: Step-by-Step Guide */}
          <div className="xl:col-span-5 space-y-4">
            <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-blue-400">
                <span>Chapter {activeChapter.chapterNumber}</span>
                <span className="font-mono text-[11px] normal-case tracking-normal text-slate-500 dark:text-slate-400">
                  {activeChapter.modulePath}
                </span>
              </div>
              <h2 className="text-lg font-bold text-[#0F172A] dark:text-white leading-snug">
                {activeChapter.title}
              </h2>
              <p className="text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {activeChapter.summary}
              </p>
              <div className="pt-1 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 text-[11px] font-mono text-teal-700 dark:text-teal-300">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Permissions: {activeChapter.requiredPermissions}</span>
              </div>
            </div>

            <div className="space-y-2.5">
              {activeChapter.steps.map((step) => {
                const highlighted = hoveredCallout === step.stepNumber;
                return (
                  <div
                    key={step.stepNumber}
                    onMouseEnter={() => setHoveredCallout(step.stepNumber)}
                    onMouseLeave={() => setHoveredCallout(null)}
                    className={`rounded-xl border p-3.5 transition-colors cursor-default ${
                      highlighted
                        ? 'bg-blue-50/70 border-blue-400 dark:bg-blue-950/40 dark:border-blue-500'
                        : 'bg-white dark:bg-[#111C2D] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className="w-6 h-6 rounded-full bg-[#2563EB] text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {step.stepNumber}
                      </span>
                      <div className="min-w-0">
                        <h3 className="text-[13px] font-bold text-[#0F172A] dark:text-white">
                          {step.title}
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                          {step.instruction}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl border border-teal-200 dark:border-teal-800/70 bg-teal-50/80 dark:bg-teal-950/30 p-4">
              <p className="text-xs font-bold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                <Layers className="w-4 h-4 shrink-0" />
                Ledger & Inventory Engine Impact
              </p>
              <p className="text-xs text-teal-800 dark:text-teal-300 mt-1 leading-relaxed">
                {activeChapter.ledgerImpact}
              </p>
            </div>
          </div>

          {/* Right Column: Annotated UI Snapshot */}
          <div className="xl:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1524] overflow-hidden shadow-sm">
              {/* App Top Window Bar */}
              <div className="bg-[#0F172A] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold text-white truncate">
                    UI Snapshot: {activeChapter.snapshotHeaderTitle}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700">
                    <button
                      type="button"
                      onClick={() => setSnapshotViewMode('image')}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        snapshotViewMode === 'image'
                          ? 'bg-[#2563EB] text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <ImageIcon className="w-3 h-3" />
                      Screen Image
                    </button>
                    <button
                      type="button"
                      onClick={() => setSnapshotViewMode('wireframe')}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        snapshotViewMode === 'wireframe'
                          ? 'bg-[#2563EB] text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <LayoutGrid className="w-3 h-3" />
                      Layout Map
                    </button>
                  </div>

                  {snapshotViewMode === 'image' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowPins((prev) => !prev)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                          showPins
                            ? 'bg-red-600/90 border-red-500 text-white'
                            : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                        }`}
                        title={showPins ? 'Hide numbered callout pins' : 'Show numbered callout pins'}
                      >
                        {showPins ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        Pins
                      </button>
                      <button
                        type="button"
                        onClick={() => setLightboxOpen(true)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold transition-colors"
                        title="Open full-screen snapshot zoom"
                      >
                        <Maximize2 className="w-3 h-3" />
                        Zoom
                      </button>
                    </>
                  )}
                </div>
              </div>

              {snapshotViewMode === 'image' ? (
                <div>
                  {/* 16:9 Screen Snapshot with Interactive Callout Pins */}
                  <div className="relative aspect-video w-full bg-slate-950 overflow-hidden">
                    <img
                      src={activeChapter.snapshotImageUrl}
                      alt={activeChapter.snapshotAlt}
                      referrerPolicy="no-referrer"
                      onClick={() => setLightboxOpen(true)}
                      className="w-full h-full object-cover cursor-zoom-in block select-none"
                    />
                    {showPins &&
                      activeChapter.snapshotCallouts.map((pin) => {
                        const matchedStep = activeChapter.steps.find(
                          (s) => s.stepNumber === pin.stepNumber
                        );
                        const isHighlighted = hoveredCallout === pin.stepNumber;
                        const flipLeft = pin.x > 62;
                        const flipDown = pin.y < 18;

                        return (
                          <div
                            key={pin.stepNumber}
                            style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
                            onMouseEnter={() => setHoveredCallout(pin.stepNumber)}
                            onMouseLeave={() => setHoveredCallout(null)}
                            className={`absolute -translate-x-1/2 -translate-y-1/2 ${
                              isHighlighted ? 'z-20' : 'z-10'
                            }`}
                          >
                            <button
                              type="button"
                              onFocus={() => setHoveredCallout(pin.stepNumber)}
                              onBlur={() => setHoveredCallout(null)}
                              onClick={() => setLightboxOpen(true)}
                              aria-label={`Step ${pin.stepNumber}: ${matchedStep?.title || ''}`}
                              className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-[#DC2626] text-white text-xs font-bold flex items-center justify-center border-2 border-white shadow-md transition-transform ${
                                isHighlighted
                                  ? 'scale-125 ring-4 ring-red-500/40'
                                  : 'hover:scale-110'
                              }`}
                            >
                              {pin.stepNumber}
                            </button>

                            {isHighlighted && matchedStep && (
                              <div
                                className={`pointer-events-none absolute whitespace-nowrap rounded-lg bg-[#0F172A]/95 text-white px-2.5 py-1.5 text-[11px] font-semibold shadow-lg border border-slate-700 ${
                                  flipDown ? 'top-full mt-2' : 'bottom-full mb-2'
                                } ${flipLeft ? 'right-0' : 'left-0'}`}
                              >
                                <span className="text-red-400 mr-1">
                                  Step {matchedStep.stepNumber}:
                                </span>
                                {matchedStep.title}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>

                  {/* Interactive Legend & Zoom Caption Strip */}
                  <div className="bg-slate-50 dark:bg-[#0A111E] border-t border-slate-200 dark:border-slate-800 px-3.5 py-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        Click snapshot to zoom full-screen • Hover any step (1–{activeChapter.steps.length}) to highlight its control
                      </span>
                      <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300 font-semibold border border-blue-200 dark:border-blue-800/70">
                        {activeChapter.snapshotHeaderAction}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {activeChapter.steps.map((step) => {
                        const active = hoveredCallout === step.stepNumber;
                        return (
                          <button
                            key={step.stepNumber}
                            type="button"
                            onMouseEnter={() => setHoveredCallout(step.stepNumber)}
                            onMouseLeave={() => setHoveredCallout(null)}
                            onClick={() => setLightboxOpen(true)}
                            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                              active
                                ? 'bg-red-50 border-red-300 text-red-900 dark:bg-red-950/50 dark:border-red-700 dark:text-red-200'
                                : 'bg-white dark:bg-[#111C2D] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                            }`}
                          >
                            <span className="w-4 h-4 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                              {step.stepNumber}
                            </span>
                            <span className="truncate max-w-[170px]">{step.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Desktop Positioned Wireframe Canvas (md+) */}
                  <div className="hidden md:block relative w-full h-[460px] bg-slate-50 dark:bg-[#09101C] p-3">
                    {activeChapter.snapshotRegions.map((reg) => {
                      const normTop = Math.max(0, ((reg.y - 10) / 90) * 100);
                      const normHeight = (reg.h / 90) * 100;
                      const isHighlighted =
                        reg.calloutNumber !== undefined && hoveredCallout === reg.calloutNumber;

                      return (
                        <div
                          key={reg.id}
                          onMouseEnter={() =>
                            reg.calloutNumber !== undefined && setHoveredCallout(reg.calloutNumber)
                          }
                          onMouseLeave={() => setHoveredCallout(null)}
                          style={{
                            left: `${reg.x}%`,
                            top: `${normTop}%`,
                            width: `${reg.w}%`,
                            height: `${normHeight}%`,
                          }}
                          className={`absolute rounded-lg border p-2.5 transition-all overflow-hidden ${
                            REGION_TONE_CLASSES[reg.tone]
                          } ${isHighlighted ? 'ring-2 ring-red-500 ring-offset-1 dark:ring-offset-slate-900 z-10' : ''}`}
                        >
                          {reg.calloutNumber !== undefined && (
                            <span
                              aria-label={`Callout ${reg.calloutNumber}`}
                              className="absolute top-1.5 left-1.5 w-5 h-5 rounded-full bg-[#DC2626] text-white text-[11px] font-bold flex items-center justify-center shadow-xs"
                            >
                              {reg.calloutNumber}
                            </span>
                          )}
                          <div className={reg.calloutNumber !== undefined ? 'pl-6' : ''}>
                            <p className="text-[11px] font-bold leading-snug">{reg.title}</p>
                            {reg.subtitle && (
                              <p
                                className={`text-[10px] mt-1 leading-snug ${REGION_SUBTEXT_CLASSES[reg.tone]}`}
                              >
                                {reg.subtitle}
                              </p>
                            )}
                          </div>
                          {reg.rows && reg.rows.length > 0 && (
                            <div
                              className={`mt-1.5 space-y-0.5 font-mono text-[10px] leading-snug ${
                                reg.calloutNumber !== undefined ? 'pl-6' : ''
                              } ${REGION_SUBTEXT_CLASSES[reg.tone]}`}
                            >
                              {reg.rows.map((line, i) => (
                                <div key={i} className="truncate">
                                  {line}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Mobile Stacked Wireframe Regions (< md) */}
                  <div className="md:hidden p-3 space-y-2.5 bg-slate-50 dark:bg-[#09101C]">
                    {activeChapter.snapshotRegions.map((reg) => (
                      <div
                        key={reg.id}
                        className={`rounded-lg border p-3 ${REGION_TONE_CLASSES[reg.tone]}`}
                      >
                        <div className="flex items-start gap-2">
                          {reg.calloutNumber !== undefined && (
                            <span className="w-5 h-5 rounded-full bg-[#DC2626] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                              {reg.calloutNumber}
                            </span>
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-bold leading-snug">{reg.title}</p>
                            {reg.subtitle && (
                              <p className={`text-[11px] mt-1 ${REGION_SUBTEXT_CLASSES[reg.tone]}`}>
                                {reg.subtitle}
                              </p>
                            )}
                            {reg.rows && reg.rows.length > 0 && (
                              <div
                                className={`mt-1.5 space-y-1 font-mono text-[11px] ${REGION_SUBTEXT_CLASSES[reg.tone]}`}
                              >
                                {reg.rows.map((line, i) => (
                                  <div key={i}>{line}</div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Operational Pro Tips */}
            <div className="rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/30 p-4">
              <p className="text-xs font-bold text-blue-950 dark:text-blue-200 flex items-center gap-1.5">
                <Lightbulb className="w-4 h-4 shrink-0 text-[#2563EB] dark:text-blue-400" />
                Operational Tips
              </p>
              <ul className="mt-1.5 space-y-1 text-xs text-blue-900 dark:text-blue-200 list-disc pl-4">
                {activeChapter.proTips.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            </div>

            {/* Chapter Prev / Next Controls */}
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={activeTabIndex === 0}
                onClick={() => setActiveTabIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C2D] text-xs font-semibold text-slate-700 dark:text-slate-300 disabled:opacity-40 hover:border-slate-300 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Chapter
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                Section {activeTabIndex + 1} of {DOC_CHAPTERS.length + 1}
              </span>
              <button
                type="button"
                onClick={() =>
                  setActiveTabIndex((i) => Math.min(DOC_CHAPTERS.length, i + 1))
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C2D] text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-slate-300 transition-colors"
              >
                {activeTabIndex === DOC_CHAPTERS.length - 1 ? 'Quick Reference' : 'Next Chapter'}
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Reference View (Section 09) */}
      {isQuickRef && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  POS Terminal Keyboard Shortcuts
                </h2>
              </div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Shortcut</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {QUICK_SHORTCUTS.map((s) => (
                    <tr key={s.key}>
                      <td className="px-4 py-2.5 font-mono font-bold text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
                        {s.key}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                        {s.action}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Standard UOM Conversion Examples
                </h2>
              </div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Product</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Base Unit & Conversions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {UOM_EXAMPLES.map((item) => (
                    <tr key={item.product}>
                      <td className="px-4 py-2.5 font-semibold text-[#0F172A] dark:text-white align-top whitespace-nowrap">
                        {item.product}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                        <span className="font-semibold text-teal-700 dark:text-teal-300">
                          {item.base}
                        </span>
                        <span className="block text-[11px] mt-0.5">{item.conversions}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-5">
            <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Product Classification Matrix
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-semibold">Item Type</th>
                      <th className="text-left px-4 py-2.5 font-semibold">POS Sell</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Inventory</th>
                      <th className="text-left px-4 py-2.5 font-semibold">BOM / Use</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Examples</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {ITEM_CLASSIFICATION_CHEATSHEET.map((row) => (
                      <tr key={row.type}>
                        <td className="px-4 py-2.5 font-semibold text-[#0F172A] dark:text-white whitespace-nowrap">
                          {row.type}
                        </td>
                        <td
                          className={`px-4 py-2.5 font-semibold ${
                            row.pos === 'Yes'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {row.pos}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                          {row.inventory}
                        </td>
                        <td className="px-4 py-2.5 text-[#2563EB] dark:text-blue-400 font-medium">
                          {row.bom}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">
                          {row.example}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/30 p-4 space-y-1.5">
              <p className="text-xs font-bold text-blue-950 dark:text-blue-200">
                Core Data Integrity & Multi-Branch Rules
              </p>
              <ul className="space-y-1 text-xs text-blue-900 dark:text-blue-200 list-disc pl-4">
                <li>
                  Duplicate product names are rejected automatically across Add/Edit forms, catalog duplicates, and Excel/CSV imports.
                </li>
                <li>
                  Every stock movement (sales, purchase receipts, conversions, transfers, BOM production) logs previous and new Base Unit quantities, unit cost, user, and timestamp.
                </li>
                <li>
                  Branch pricing, unit barcodes, and role permissions remain strictly isolated per branch and tenant.
                </li>
              </ul>
            </div>

            <div className="flex justify-start">
              <button
                type="button"
                onClick={() => setActiveTabIndex(DOC_CHAPTERS.length - 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C2D] text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-slate-300 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                Back to Chapter 08
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Fullscreen Snapshot Lightbox Modal */}
      {lightboxOpen && activeChapter && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${activeChapter.chapterNumber}. ${activeChapter.title} UI Snapshot`}
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-[75] bg-slate-950/85 flex items-center justify-center p-3 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl rounded-2xl border border-slate-700 bg-[#0F172A] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
          >
            {/* Lightbox Header */}
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-blue-400">
                  Chapter {activeChapter.chapterNumber} • {activeChapter.modulePath}
                </p>
                <h3 className="text-sm sm:text-base font-bold text-white truncate">
                  {activeChapter.snapshotHeaderTitle}
                </h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowPins((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    showPins
                      ? 'bg-red-600 border-red-500 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  {showPins ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  {showPins ? 'Pins On' : 'Pins Off'}
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors"
                >
                  <X className="w-4 h-4" />
                  Close
                </button>
              </div>
            </div>

            {/* Lightbox Stage */}
            <div className="p-3 sm:p-4 overflow-y-auto space-y-3">
              <div className="relative aspect-video w-full max-h-[62vh] mx-auto bg-slate-950 rounded-xl overflow-hidden border border-slate-800">
                <img
                  src={activeChapter.snapshotImageUrl}
                  alt={activeChapter.snapshotAlt}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain block select-none"
                />
                {showPins &&
                  activeChapter.snapshotCallouts.map((pin) => {
                    const matchedStep = activeChapter.steps.find(
                      (s) => s.stepNumber === pin.stepNumber
                    );
                    const isHighlighted = hoveredCallout === pin.stepNumber;
                    const flipLeft = pin.x > 65;
                    const flipDown = pin.y < 18;

                    return (
                      <div
                        key={pin.stepNumber}
                        style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
                        onMouseEnter={() => setHoveredCallout(pin.stepNumber)}
                        onMouseLeave={() => setHoveredCallout(null)}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 ${
                          isHighlighted ? 'z-20' : 'z-10'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-full bg-[#DC2626] text-white text-xs font-bold flex items-center justify-center border-2 border-white shadow-lg transition-transform ${
                            isHighlighted ? 'scale-125 ring-4 ring-red-500/40' : ''
                          }`}
                        >
                          {pin.stepNumber}
                        </span>
                        {isHighlighted && matchedStep && (
                          <div
                            className={`pointer-events-none absolute whitespace-nowrap rounded-lg bg-[#0F172A]/95 text-white px-3 py-1.5 text-xs font-semibold shadow-xl border border-slate-700 ${
                              flipDown ? 'top-full mt-2' : 'bottom-full mb-2'
                            } ${flipLeft ? 'right-0' : 'left-0'}`}
                          >
                            <span className="text-red-400 mr-1">
                              Step {matchedStep.stepNumber}:
                            </span>
                            {matchedStep.title}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>

              {/* Bottom Step Legend Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                {activeChapter.steps.map((step) => {
                  const active = hoveredCallout === step.stepNumber;
                  return (
                    <div
                      key={step.stepNumber}
                      onMouseEnter={() => setHoveredCallout(step.stepNumber)}
                      onMouseLeave={() => setHoveredCallout(null)}
                      className={`rounded-lg border p-2.5 transition-colors cursor-default ${
                        active
                          ? 'bg-slate-800 border-red-500 text-white'
                          : 'bg-slate-900/90 border-slate-800 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-[#DC2626] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                          {step.stepNumber}
                        </span>
                        <p className="text-xs font-bold text-white truncate">{step.title}</p>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1 line-clamp-2 leading-snug">
                        {step.instruction}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default DocumentationPage;
