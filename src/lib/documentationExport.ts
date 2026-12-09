import { jsPDF } from 'jspdf';
import PptxGenJS from 'pptxgenjs';
import {
  DOC_CHAPTERS,
  ITEM_CLASSIFICATION_CHEATSHEET,
  QUICK_SHORTCUTS,
  type DocChapter,
  type SnapshotRegion,
  type SnapshotScreenId,
} from './documentationData';

export interface DocumentationExportOptions {
  organizationName?: string;
  fileNameBase?: string;
  /** Optional map of chapter ID -> base64 data URI (image/jpeg or image/png) */
  snapshotImages?: Partial<Record<SnapshotScreenId, string>>;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function rasterizeSvgTextToPngDataUri(svgText: string): Promise<string | undefined> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return undefined;
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load SVG snapshot image'));
      el.src = objectUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function loadSnapshotDataUrisForBrowser(): Promise<
  Partial<Record<SnapshotScreenId, string>>
> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return {};
  }
  const entries = await Promise.all(
    DOC_CHAPTERS.map(async (chapter): Promise<[SnapshotScreenId, string] | null> => {
      try {
        const res = await fetch(chapter.snapshotImageUrl);
        if (!res.ok) return null;
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (
          chapter.snapshotImageUrl.toLowerCase().endsWith('.svg') ||
          contentType.includes('svg')
        ) {
          const svgText = await res.text();
          const pngUri = await rasterizeSvgTextToPngDataUri(svgText);
          return pngUri ? [chapter.id, pngUri] : null;
        }
        const buf = await res.arrayBuffer();
        const mime =
          contentType.includes('png') || chapter.snapshotImageUrl.toLowerCase().endsWith('.png')
            ? 'image/png'
            : 'image/jpeg';
        const dataUri = `data:${mime};base64,${arrayBufferToBase64(buf)}`;
        return [chapter.id, dataUri];
      } catch {
        return null;
      }
    })
  );

  const map: Partial<Record<SnapshotScreenId, string>> = {};
  for (const item of entries) {
    if (item) {
      map[item[0]] = item[1];
    }
  }
  return map;
}

function getToneColors(tone: SnapshotRegion['tone']): {
  fill: string;
  border: string;
  titleColor: string;
  bodyColor: string;
} {
  switch (tone) {
    case 'primary':
      return { fill: '2563EB', border: '1D4ED8', titleColor: 'FFFFFF', bodyColor: 'DBEAFE' };
    case 'success':
      return { fill: '16A34A', border: '15803D', titleColor: 'FFFFFF', bodyColor: 'DCFCE7' };
    case 'dark':
      return { fill: '0F172A', border: '1E293B', titleColor: 'FFFFFF', bodyColor: 'CBD5E1' };
    case 'warning':
      return { fill: 'FFFBEB', border: 'F59E0B', titleColor: '78350F', bodyColor: '92400E' };
    case 'accent':
      return { fill: 'EFF6FF', border: '93C5FD', titleColor: '1E3A8A', bodyColor: '1E40AF' };
    case 'surface':
      return { fill: 'F1F5F9', border: 'CBD5E1', titleColor: '0F172A', bodyColor: '475569' };
    default:
      return { fill: 'FFFFFF', border: 'CBD5E1', titleColor: '0F172A', bodyColor: '334155' };
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ============================================================================
// POWERPOINT (.pptx) GENERATOR
// ============================================================================

export function buildDocumentationPptx(options?: DocumentationExportOptions): PptxGenJS {
  const orgName = (options?.organizationName || 'SkymaxPOS Enterprise POS').trim();
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333" x 7.5"
  pptx.title = `${orgName} — Operations & Inventory Guide`;
  pptx.subject = 'Step-by-Step Standard Operating Procedures with UI Snapshots';
  pptx.author = orgName;
  pptx.company = orgName;

  const totalSlides = DOC_CHAPTERS.length + 2;

  // -------------------------------------------------------------------------
  // SLIDE 1: EXECUTIVE COVER SLIDE
  // -------------------------------------------------------------------------
  const cover = pptx.addSlide();
  cover.background = { color: '0F172A' };
  cover.addShape('rect', {
    x: 0,
    y: 0,
    w: 13.333,
    h: 0.14,
    fill: { color: '2563EB' },
    line: { color: '2563EB', width: 0 },
  });

  cover.addText(orgName.toUpperCase(), {
    x: 0.7,
    y: 0.9,
    w: 5.8,
    h: 0.35,
    fontFace: 'Segoe UI',
    fontSize: 11,
    bold: true,
    color: '60A5FA',
    charSpacing: 2,
  });

  cover.addText('Operations & Inventory\nDocumentation Guide', {
    x: 0.7,
    y: 1.4,
    w: 5.8,
    h: 1.6,
    fontFace: 'Segoe UI',
    fontSize: 34,
    bold: true,
    color: 'FFFFFF',
    valign: 'top',
  });

  cover.addText(
    'Step-by-step standard operating procedures with annotated screen snapshots covering POS sales, catalog & UOM setup, stock intake, conversions, inter-branch transfers, BOM manufacturing, refunds, and financial reports.',
    {
      x: 0.7,
      y: 3.15,
      w: 5.6,
      h: 1.3,
      fontFace: 'Segoe UI',
      fontSize: 13,
      color: 'CBD5E1',
      valign: 'top',
    }
  );

  cover.addShape('roundRect', {
    x: 0.7,
    y: 4.85,
    w: 5.4,
    h: 1.35,
    rectRadius: 0.08,
    fill: { color: '1E293B' },
    line: { color: '334155', width: 1 },
  });
  cover.addText('Audience & Scope', {
    x: 0.9,
    y: 4.98,
    w: 5.0,
    h: 0.3,
    fontFace: 'Segoe UI',
    fontSize: 10.5,
    bold: true,
    color: '93C5FD',
  });
  cover.addText(
    '• Cashiers & Store Supervisors — POS checkout, shifts, holds, returns\n• Inventory & Warehouse Staff — UOMs, purchasing, conversions, transfers\n• Production & Finance Teams — BOM recipes, P&L reports, audit logs',
    {
      x: 0.9,
      y: 5.3,
      w: 5.0,
      h: 0.8,
      fontFace: 'Segoe UI',
      fontSize: 9.5,
      color: 'E2E8F0',
    }
  );

  // Right-side visual module grid on Cover Slide
  cover.addText('MODULES COVERED (SLIDES 2–10)', {
    x: 6.75,
    y: 0.9,
    w: 5.9,
    h: 0.35,
    fontFace: 'Segoe UI',
    fontSize: 10,
    bold: true,
    color: '94A3B8',
    charSpacing: 1.5,
  });

  DOC_CHAPTERS.forEach((ch, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = 6.75 + col * 2.98;
    const cy = 1.4 + row * 1.32;
    cover.addShape('roundRect', {
      x: cx,
      y: cy,
      w: 2.82,
      h: 1.15,
      rectRadius: 0.08,
      fill: { color: '1E293B' },
      line: { color: '334155', width: 1 },
    });
    cover.addShape('ellipse', {
      x: cx + 0.14,
      y: cy + 0.14,
      w: 0.32,
      h: 0.32,
      fill: { color: '2563EB' },
      line: { color: '2563EB', width: 0 },
    });
    cover.addText(ch.chapterNumber, {
      x: cx + 0.14,
      y: cy + 0.14,
      w: 0.32,
      h: 0.32,
      fontFace: 'Segoe UI',
      fontSize: 9,
      bold: true,
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
    });
    cover.addText(ch.shortLabel, {
      x: cx + 0.54,
      y: cy + 0.14,
      w: 2.15,
      h: 0.32,
      fontFace: 'Segoe UI',
      fontSize: 11,
      bold: true,
      color: 'FFFFFF',
      valign: 'middle',
    });
    cover.addText(ch.title, {
      x: cx + 0.14,
      y: cy + 0.52,
      w: 2.54,
      h: 0.55,
      fontFace: 'Segoe UI',
      fontSize: 8.5,
      color: 'CBD5E1',
      valign: 'top',
    });
  });

  cover.addText(`Slide 1 of ${totalSlides}`, {
    x: 11.4,
    y: 7.05,
    w: 1.5,
    h: 0.3,
    fontFace: 'Segoe UI',
    fontSize: 8.5,
    color: '64748B',
    align: 'right',
  });

  // -------------------------------------------------------------------------
  // SLIDES 2..9: CHAPTER WALKTHROUGH + ANNOTATED SNAPSHOT
  // -------------------------------------------------------------------------
  DOC_CHAPTERS.forEach((chapter, idx) => {
    renderChapterSlide(pptx, chapter, idx + 2, totalSlides, orgName, options?.snapshotImages);
  });

  // -------------------------------------------------------------------------
  // SLIDE 10: QUICK REFERENCE, SHORTCUTS & CLASSIFICATION MATRIX
  // -------------------------------------------------------------------------
  const refSlide = pptx.addSlide();
  refSlide.background = { color: 'F8FAFC' };

  refSlide.addShape('rect', {
    x: 0,
    y: 0,
    w: 13.333,
    h: 0.78,
    fill: { color: '0F172A' },
    line: { color: '0F172A', width: 0 },
  });
  refSlide.addText('09. Quick Reference — POS Shortcuts, UOM Math & Item Classifications', {
    x: 0.45,
    y: 0.15,
    w: 9.5,
    h: 0.48,
    fontFace: 'Segoe UI',
    fontSize: 17,
    bold: true,
    color: 'FFFFFF',
    valign: 'middle',
  });
  refSlide.addText('System Reference Sheet', {
    x: 10.1,
    y: 0.15,
    w: 2.8,
    h: 0.48,
    fontFace: 'Segoe UI',
    fontSize: 10,
    color: '93C5FD',
    align: 'right',
    valign: 'middle',
  });

  // Left: Keyboard Shortcuts + UOM Conversion Cheat Sheet
  refSlide.addText('POS Terminal Keyboard Shortcuts', {
    x: 0.45,
    y: 1.0,
    w: 4.3,
    h: 0.35,
    fontFace: 'Segoe UI',
    fontSize: 12,
    bold: true,
    color: '0F172A',
  });

  refSlide.addTable(
    [
      [
        { text: 'Key', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'Action', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
      ],
      ...QUICK_SHORTCUTS.map((s) => [
        { text: s.key, options: { bold: true, color: '1D4ED8', fontFace: 'Consolas' } },
        { text: s.action, options: { color: '334155' } },
      ]),
    ],
    {
      x: 0.45,
      y: 1.4,
      w: 4.3,
      colW: [1.05, 3.25],
      fontSize: 9.5,
      fontFace: 'Segoe UI',
      border: { type: 'solid', pt: 0.5, color: 'CBD5E1' },
      fill: { color: 'FFFFFF' },
      rowH: 0.42,
    }
  );

  refSlide.addText('Standard UOM Conversion Examples', {
    x: 0.45,
    y: 3.75,
    w: 4.3,
    h: 0.35,
    fontFace: 'Segoe UI',
    fontSize: 12,
    bold: true,
    color: '0F172A',
  });

  refSlide.addTable(
    [
      [
        { text: 'Product', options: { bold: true, fill: { color: '0D9488' }, color: 'FFFFFF' } },
        { text: 'Base Unit & Conversions', options: { bold: true, fill: { color: '0D9488' }, color: 'FFFFFF' } },
      ],
      [
        { text: 'Bottled Drinks', options: { bold: true, color: '0F172A' } },
        { text: 'Base: BTL  |  1 Pack = 6 BTL  |  1 Carton = 24 BTL', options: { color: '334155' } },
      ],
      [
        { text: 'Paracetamol', options: { bold: true, color: '0F172A' } },
        { text: 'Base: TAB  |  1 Strip = 10 TAB  |  1 Box = 100 TAB', options: { color: '334155' } },
      ],
      [
        { text: 'Bulk Sugar', options: { bold: true, color: '0F172A' } },
        { text: 'Base: KG  |  1 Bag = 50 KG  |  Decimal Qty: Yes (0.5 KG)', options: { color: '334155' } },
      ],
      [
        { text: 'Cooking Oil', options: { bold: true, color: '0F172A' } },
        { text: 'Base: LTR  |  1 Jerrycan = 25 LTR  |  1 ML = 0.001 LTR', options: { color: '334155' } },
      ],
    ],
    {
      x: 0.45,
      y: 4.15,
      w: 4.3,
      colW: [1.35, 2.95],
      fontSize: 9,
      fontFace: 'Segoe UI',
      border: { type: 'solid', pt: 0.5, color: 'CBD5E1' },
      fill: { color: 'FFFFFF' },
      rowH: 0.54,
    }
  );

  // Right: Product Classification Matrix
  refSlide.addText('Product Classification Matrix (Catalog & Inventory Engine)', {
    x: 5.05,
    y: 1.0,
    w: 7.8,
    h: 0.35,
    fontFace: 'Segoe UI',
    fontSize: 12,
    bold: true,
    color: '0F172A',
  });

  refSlide.addTable(
    [
      [
        { text: 'Item Type', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'POS Sell', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'Inventory', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'BOM / Use', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
        { text: 'Examples', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
      ],
      ...ITEM_CLASSIFICATION_CHEATSHEET.map((row) => [
        { text: row.type, options: { bold: true, color: '0F172A' } },
        { text: row.pos, options: { color: row.pos === 'Yes' ? '15803D' : '64748B', bold: true } },
        { text: row.inventory, options: { color: '334155' } },
        { text: row.bom, options: { color: '1D4ED8' } },
        { text: row.example, options: { color: '475569' } },
      ]),
    ],
    {
      x: 5.05,
      y: 1.4,
      w: 7.82,
      colW: [1.55, 0.9, 1.0, 1.1, 3.27],
      fontSize: 9.5,
      fontFace: 'Segoe UI',
      border: { type: 'solid', pt: 0.5, color: 'CBD5E1' },
      fill: { color: 'FFFFFF' },
      rowH: 0.62,
    }
  );

  refSlide.addShape('roundRect', {
    x: 5.05,
    y: 5.45,
    w: 7.82,
    h: 1.15,
    rectRadius: 0.08,
    fill: { color: 'EFF6FF' },
    line: { color: '93C5FD', width: 1 },
  });
  refSlide.addText('Key Data Integrity Rules', {
    x: 5.25,
    y: 5.56,
    w: 7.4,
    h: 0.28,
    fontFace: 'Segoe UI',
    fontSize: 10,
    bold: true,
    color: '1E3A8A',
  });
  refSlide.addText(
    '• Duplicate product names are rejected automatically across forms, duplicates, and Excel/CSV imports.\n• Every stock movement (sales, purchase receipts, conversions, transfers, BOM production) records before/after balances in Base Units.\n• Multi-branch pricing, unit barcodes, and role permissions remain isolated per branch and organization.',
    {
      x: 5.25,
      y: 5.86,
      w: 7.4,
      h: 0.68,
      fontFace: 'Segoe UI',
      fontSize: 8.8,
      color: '1E40AF',
    }
  );

  refSlide.addText(`${orgName}  •  Operations Guide  •  Slide ${totalSlides} of ${totalSlides}`, {
    x: 0.45,
    y: 7.1,
    w: 12.4,
    h: 0.25,
    fontFace: 'Segoe UI',
    fontSize: 8.5,
    color: '64748B',
    align: 'right',
  });

  return pptx;
}

function renderChapterSlide(
  pptx: PptxGenJS,
  chapter: DocChapter,
  slideNumber: number,
  totalSlides: number,
  orgName: string,
  snapshotImages?: Partial<Record<SnapshotScreenId, string>>
): void {
  const slide = pptx.addSlide();
  slide.background = { color: 'F8FAFC' };

  // Header strip
  slide.addShape('rect', {
    x: 0,
    y: 0,
    w: 13.333,
    h: 0.78,
    fill: { color: '0F172A' },
    line: { color: '0F172A', width: 0 },
  });
  slide.addText(`${chapter.chapterNumber}. ${chapter.title}`, {
    x: 0.45,
    y: 0.14,
    w: 8.5,
    h: 0.5,
    fontFace: 'Segoe UI',
    fontSize: 17,
    bold: true,
    color: 'FFFFFF',
    valign: 'middle',
  });
  slide.addText(chapter.modulePath, {
    x: 8.95,
    y: 0.14,
    w: 3.95,
    h: 0.5,
    fontFace: 'Segoe UI',
    fontSize: 9.5,
    color: '93C5FD',
    align: 'right',
    valign: 'middle',
  });

  // Left Column: Summary, Permissions, Steps, Ledger Impact
  slide.addText(chapter.summary, {
    x: 0.45,
    y: 0.88,
    w: 4.95,
    h: 0.46,
    fontFace: 'Segoe UI',
    fontSize: 9,
    color: '475569',
    valign: 'top',
  });
  slide.addText(`Permissions: ${chapter.requiredPermissions}`, {
    x: 0.45,
    y: 1.36,
    w: 4.95,
    h: 0.24,
    fontFace: 'Consolas',
    fontSize: 8,
    color: '0F766E',
  });

  const stepStartY = 1.66;
  const availableStepsH = 4.46;
  const gap = 0.08;
  const stepCount = chapter.steps.length;
  const stepH = (availableStepsH - gap * (stepCount - 1)) / stepCount;

  chapter.steps.forEach((step, sIdx) => {
    const sy = stepStartY + sIdx * (stepH + gap);
    slide.addShape('roundRect', {
      x: 0.45,
      y: sy,
      w: 4.95,
      h: stepH,
      rectRadius: 0.06,
      fill: { color: 'FFFFFF' },
      line: { color: 'CBD5E1', width: 0.75 },
    });
    slide.addShape('ellipse', {
      x: 0.57,
      y: sy + 0.12,
      w: 0.3,
      h: 0.3,
      fill: { color: '2563EB' },
      line: { color: '2563EB', width: 0 },
    });
    slide.addText(String(step.stepNumber), {
      x: 0.57,
      y: sy + 0.12,
      w: 0.3,
      h: 0.3,
      fontFace: 'Segoe UI',
      fontSize: 9.5,
      bold: true,
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
    });
    slide.addText(step.title, {
      x: 0.96,
      y: sy + 0.08,
      w: 4.34,
      h: 0.24,
      fontFace: 'Segoe UI',
      fontSize: 9.5,
      bold: true,
      color: '0F172A',
      valign: 'middle',
    });
    slide.addText(step.instruction, {
      x: 0.96,
      y: sy + 0.33,
      w: 4.34,
      h: Math.max(0.32, stepH - 0.39),
      fontFace: 'Segoe UI',
      fontSize: 8.2,
      color: '334155',
      valign: 'top',
    });
  });

  // Ledger Impact Box
  slide.addShape('roundRect', {
    x: 0.45,
    y: 6.24,
    w: 4.95,
    h: 0.84,
    rectRadius: 0.06,
    fill: { color: 'F0FDFA' },
    line: { color: '5EEAD4', width: 0.75 },
  });
  slide.addText(`Ledger & Engine Impact: ${chapter.ledgerImpact}`, {
    x: 0.58,
    y: 6.32,
    w: 4.7,
    h: 0.68,
    fontFace: 'Segoe UI',
    fontSize: 8.2,
    color: '115E59',
    valign: 'middle',
  });

  // Right Column: Annotated UI Snapshot Window
  const winX = 5.62;
  const winY = 0.92;
  const winW = 7.26;
  const winH = 5.56;

  slide.addShape('roundRect', {
    x: winX,
    y: winY,
    w: winW,
    h: winH,
    rectRadius: 0.08,
    fill: { color: 'FFFFFF' },
    line: { color: '94A3B8', width: 1 },
  });

  // Window Top Bar
  slide.addShape('rect', {
    x: winX,
    y: winY,
    w: winW,
    h: 0.44,
    fill: { color: '1E293B' },
    line: { color: '1E293B', width: 0 },
  });
  slide.addText(`UI Snapshot: ${chapter.snapshotHeaderTitle}`, {
    x: winX + 0.18,
    y: winY + 0.05,
    w: 4.85,
    h: 0.34,
    fontFace: 'Segoe UI',
    fontSize: 9.5,
    bold: true,
    color: 'FFFFFF',
    valign: 'middle',
  });
  slide.addShape('roundRect', {
    x: winX + winW - 2.05,
    y: winY + 0.08,
    w: 1.9,
    h: 0.28,
    rectRadius: 0.05,
    fill: { color: '2563EB' },
    line: { color: '2563EB', width: 0 },
  });
  slide.addText(chapter.snapshotHeaderAction, {
    x: winX + winW - 2.05,
    y: winY + 0.08,
    w: 1.9,
    h: 0.28,
    fontFace: 'Segoe UI',
    fontSize: 7.8,
    bold: true,
    color: 'FFFFFF',
    align: 'center',
    valign: 'middle',
  });

  // Inner Canvas for real UI snapshot image (or structured wireframe fallback)
  const canvasX = winX + 0.08;
  const canvasY = winY + 0.46;
  const canvasW = winW - 0.16;
  const canvasH = winH - 0.54;

  const imgData = snapshotImages?.[chapter.id];
  if (imgData) {
    const imgW = canvasW;
    const imgH = (imgW * 9) / 16; // 16:9 (~3.99")
    const imgX = canvasX;
    const imgY = canvasY + 0.04;

    slide.addShape('rect', {
      x: imgX,
      y: imgY,
      w: imgW,
      h: imgH,
      fill: { color: '0F172A' },
      line: { color: 'CBD5E1', width: 0.75 },
    });
    slide.addImage({
      data: imgData,
      x: imgX,
      y: imgY,
      w: imgW,
      h: imgH,
    });

    // Numbered red callout pins overlaid on the screenshot
    for (const pin of chapter.snapshotCallouts) {
      const cx = imgX + (pin.x / 100) * imgW;
      const cy = imgY + (pin.y / 100) * imgH;
      slide.addShape('ellipse', {
        x: cx - 0.14,
        y: cy - 0.14,
        w: 0.28,
        h: 0.28,
        fill: { color: 'DC2626' },
        line: { color: 'FFFFFF', width: 1.4 },
      });
      slide.addText(String(pin.stepNumber), {
        x: cx - 0.14,
        y: cy - 0.14,
        w: 0.28,
        h: 0.28,
        fontFace: 'Segoe UI',
        fontSize: 8.5,
        bold: true,
        color: 'FFFFFF',
        align: 'center',
        valign: 'middle',
      });
    }

    // Callout Legend Strip underneath screenshot inside snapshot window
    const legendY = imgY + imgH + 0.08;
    const legendH = Math.max(0.45, winY + winH - legendY - 0.08);
    slide.addShape('roundRect', {
      x: imgX,
      y: legendY,
      w: imgW,
      h: legendH,
      rectRadius: 0.05,
      fill: { color: 'F8FAFC' },
      line: { color: 'E2E8F0', width: 0.75 },
    });

    const cols = 2;
    const colW = (imgW - 0.24) / cols;
    chapter.steps.forEach((step, sIdx) => {
      const col = sIdx < 3 ? 0 : 1;
      const row = sIdx < 3 ? sIdx : sIdx - 3;
      const lx = imgX + 0.12 + col * (colW + 0.06);
      const ly = legendY + 0.08 + row * 0.26;
      slide.addShape('ellipse', {
        x: lx,
        y: ly + 0.02,
        w: 0.2,
        h: 0.2,
        fill: { color: 'DC2626' },
        line: { color: 'DC2626', width: 0 },
      });
      slide.addText(String(step.stepNumber), {
        x: lx,
        y: ly + 0.02,
        w: 0.2,
        h: 0.2,
        fontFace: 'Segoe UI',
        fontSize: 7.5,
        bold: true,
        color: 'FFFFFF',
        align: 'center',
        valign: 'middle',
      });
      slide.addText(step.title, {
        x: lx + 0.25,
        y: ly,
        w: colW - 0.28,
        h: 0.24,
        fontFace: 'Segoe UI',
        fontSize: 8.2,
        bold: true,
        color: '0F172A',
        valign: 'middle',
      });
    });
  } else {
    for (const reg of chapter.snapshotRegions) {
      const rx = canvasX + (reg.x / 100) * canvasW;
      // Normalize y because spec uses ~12%..96% to leave room for header
      const normY = Math.max(0, (reg.y - 10) / 90);
      const normH = reg.h / 90;
      const ry = canvasY + normY * canvasH;
      const rw = (reg.w / 100) * canvasW;
      const rh = normH * canvasH;
      const tc = getToneColors(reg.tone);

      slide.addShape('roundRect', {
        x: rx,
        y: ry,
        w: rw,
        h: rh,
        rectRadius: 0.05,
        fill: { color: tc.fill },
        line: { color: tc.border, width: 0.85 },
      });

      const textPadLeft = reg.calloutNumber ? 0.26 : 0.12;
      slide.addText(reg.title, {
        x: rx + textPadLeft,
        y: ry + 0.05,
        w: Math.max(0.5, rw - textPadLeft - 0.1),
        h: 0.26,
        fontFace: 'Segoe UI',
        fontSize: 8.8,
        bold: true,
        color: tc.titleColor,
        valign: 'top',
      });

      if (reg.subtitle) {
        slide.addText(reg.subtitle, {
          x: rx + 0.12,
          y: ry + 0.3,
          w: Math.max(0.5, rw - 0.22),
          h: Math.max(0.22, rh - 0.35),
          fontFace: 'Segoe UI',
          fontSize: 7.8,
          color: tc.bodyColor,
          valign: 'top',
        });
      } else if (reg.rows && reg.rows.length > 0) {
        slide.addText(reg.rows.join('\n'), {
          x: rx + 0.12,
          y: ry + 0.3,
          w: Math.max(0.5, rw - 0.22),
          h: Math.max(0.25, rh - 0.35),
          fontFace: 'Consolas',
          fontSize: 7.5,
          color: tc.bodyColor,
          valign: 'top',
        });
      }

      if (reg.calloutNumber !== undefined) {
        slide.addShape('ellipse', {
          x: rx - 0.07,
          y: ry - 0.07,
          w: 0.28,
          h: 0.28,
          fill: { color: 'DC2626' },
          line: { color: 'FFFFFF', width: 1.2 },
        });
        slide.addText(String(reg.calloutNumber), {
          x: rx - 0.07,
          y: ry - 0.07,
          w: 0.28,
          h: 0.28,
          fontFace: 'Segoe UI',
          fontSize: 8.5,
          bold: true,
          color: 'FFFFFF',
          align: 'center',
          valign: 'middle',
        });
      }
    }
  }

  // Pro Tip Box under Snapshot
  slide.addShape('roundRect', {
    x: winX,
    y: 6.56,
    w: winW,
    h: 0.52,
    rectRadius: 0.06,
    fill: { color: 'EFF6FF' },
    line: { color: 'BFDBFE', width: 0.75 },
  });
  slide.addText(`Tip: ${chapter.proTips.join(' ')}`, {
    x: winX + 0.14,
    y: 6.6,
    w: winW - 0.28,
    h: 0.44,
    fontFace: 'Segoe UI',
    fontSize: 8.2,
    color: '1E3A8A',
    valign: 'middle',
  });

  slide.addText(`${orgName}  •  Operations Guide  •  Slide ${slideNumber} of ${totalSlides}`, {
    x: 0.45,
    y: 7.14,
    w: 12.43,
    h: 0.24,
    fontFace: 'Segoe UI',
    fontSize: 8,
    color: '64748B',
    align: 'right',
  });
}

export async function downloadDocumentationPptx(
  options?: DocumentationExportOptions
): Promise<string> {
  const snapshotImages =
    options?.snapshotImages ??
    (typeof window !== 'undefined' ? await loadSnapshotDataUrisForBrowser() : undefined);
  const pptx = buildDocumentationPptx({ ...options, snapshotImages });
  const safeBase =
    (options?.fileNameBase || 'SkymaxPOS_Operations_Documentation')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'SkymaxPOS_Operations_Documentation';
  const fileName = `${safeBase}.pptx`;
  await pptx.writeFile({ fileName });
  return fileName;
}

// ============================================================================
// PDF MANUAL (.pdf) GENERATOR (A4 LANDSCAPE)
// ============================================================================

export function buildDocumentationPdf(options?: DocumentationExportOptions): jsPDF {
  const orgName = (options?.organizationName || 'SkymaxPOS Enterprise POS').trim();
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });
  const pageW = doc.internal.pageSize.getWidth(); // 841.89
  const pageH = doc.internal.pageSize.getHeight(); // 595.28
  const totalPages = DOC_CHAPTERS.length + 2;

  // -------------------------------------------------------------------------
  // PAGE 1: COVER & TABLE OF CONTENTS
  // -------------------------------------------------------------------------
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, pageH, 'F');
  doc.setFillColor(37, 99, 235);
  doc.rect(0, 0, pageW, 10, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(96, 165, 250);
  doc.text(orgName.toUpperCase(), 42, 58);

  doc.setFontSize(28);
  doc.setTextColor(255, 255, 255);
  doc.text('Operations & Inventory\nDocumentation Manual', 42, 98);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(203, 213, 225);
  const introLines = doc.splitTextToSize(
    'Complete step-by-step Standard Operating Procedures with annotated UI screen snapshots covering POS sales, catalog classification, multi-unit UOMs, stock intake, conversions, inter-branch transfers, BOM manufacturing, refunds, and financial reports.',
    340
  );
  doc.text(introLines, 42, 170);

  doc.setFillColor(30, 41, 59);
  doc.setDrawColor(51, 65, 85);
  doc.roundedRect(42, 265, 340, 120, 6, 6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(147, 197, 253);
  doc.text('Included Workflows', 56, 286);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(226, 232, 240);
  doc.text(
    [
      '• Cash Shifts & POS Terminal Checkout (Single/Split/Multi-Unit)',
      '• Product Classification, Unique Names & Multiple UOM Barcodes',
      '• Opening Stock, Adjustments & Supplier Purchase Receiving (WAC)',
      '• Consumables Issuance, Carton Breaking, Repacking & Cycle Counts',
      '• Inter-Branch Stock Transfers & Manufacturing Recipes (BOM)',
      '• Returns/Refunds, 7-Tab Reports, Custom Builder & Audit Logs',
    ],
    56,
    305
  );

  // Module index cards on right
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(148, 163, 184);
  doc.text('DOCUMENTATION INDEX (PAGES 2–10)', 415, 58);

  DOC_CHAPTERS.forEach((ch, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = 415 + col * 195;
    const cy = 76 + row * 108;

    doc.setFillColor(30, 41, 59);
    doc.setDrawColor(51, 65, 85);
    doc.roundedRect(cx, cy, 184, 94, 6, 6, 'FD');

    doc.setFillColor(37, 99, 235);
    doc.circle(cx + 20, cy + 22, 10, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(ch.chapterNumber, cx + 20, cy + 25, { align: 'center' });

    doc.setFontSize(10);
    doc.text(ch.shortLabel, cx + 38, cy + 25);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(203, 213, 225);
    const tLines = doc.splitTextToSize(ch.title, 160);
    doc.text(tLines, cx + 12, cy + 48);

    doc.setFontSize(7.5);
    doc.setTextColor(147, 197, 253);
    doc.text(`Page ${idx + 2}`, cx + 12, cy + 82);
  });

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`${orgName}  •  Page 1 of ${totalPages}`, pageW - 36, pageH - 20, { align: 'right' });

  // -------------------------------------------------------------------------
  // PAGES 2..9: CHAPTER WALKTHROUGHS WITH VECTOR UI SNAPSHOTS
  // -------------------------------------------------------------------------
  DOC_CHAPTERS.forEach((chapter, idx) => {
    doc.addPage();
    renderChapterPdfPage(
      doc,
      chapter,
      idx + 2,
      totalPages,
      orgName,
      pageW,
      pageH,
      options?.snapshotImages
    );
  });

  // -------------------------------------------------------------------------
  // PAGE 10: QUICK REFERENCE & CLASSIFICATION MATRIX
  // -------------------------------------------------------------------------
  doc.addPage();
  doc.setFillColor(248, 250, 252);
  doc.rect(0, 0, pageW, pageH, 'F');

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 54, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(255, 255, 255);
  doc.text('09. Quick Reference — POS Shortcuts, UOM Math & Item Classifications', 32, 33);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(147, 197, 253);
  doc.text('System Reference Sheet', pageW - 32, 33, { align: 'right' });

  // Shortcuts Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('POS Terminal Keyboard Shortcuts', 32, 82);

  let ty = 94;
  doc.setFillColor(15, 23, 42);
  doc.rect(32, ty, 270, 22, 'F');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text('Key', 40, ty + 14);
  doc.text('Action', 105, ty + 14);
  ty += 22;

  QUICK_SHORTCUTS.forEach((s, i) => {
    doc.setFillColor(i % 2 === 0 ? 255 : 241, i % 2 === 0 ? 255 : 245, i % 2 === 0 ? 255 : 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(32, ty, 270, 24, 'FD');
    doc.setFont('courier', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(29, 78, 216);
    doc.text(s.key, 40, ty + 15);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(s.action, 105, ty + 15);
    ty += 24;
  });

  // UOM Examples Table
  ty += 26;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Standard UOM Conversion Examples', 32, ty);
  ty += 12;

  doc.setFillColor(13, 148, 136);
  doc.rect(32, ty, 270, 22, 'F');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text('Product', 40, ty + 14);
  doc.text('Base & Conversions', 120, ty + 14);
  ty += 22;

  const uomExamples = [
    ['Bottled Drinks', 'Base: BTL  |  1 Pack = 6 BTL  |  1 CTN = 24 BTL'],
    ['Paracetamol', 'Base: TAB  |  1 Strip = 10 TAB  |  1 Box = 100 TAB'],
    ['Bulk Sugar', 'Base: KG  |  1 Bag = 50 KG (Decimals Allowed)'],
    ['Cooking Oil', 'Base: LTR  |  1 Jerrycan = 25 LTR  |  0.5 LTR OK'],
  ];
  uomExamples.forEach(([prod, desc], i) => {
    doc.setFillColor(i % 2 === 0 ? 255 : 241, i % 2 === 0 ? 255 : 245, i % 2 === 0 ? 255 : 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(32, ty, 270, 26, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(prod, 40, ty + 16);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(desc, 120, ty + 16);
    ty += 26;
  });

  // Right Side: Item Classification Matrix
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Product Classification Matrix', 326, 82);

  let cy = 94;
  const colWidths = [110, 56, 66, 72, 180];
  const headers = ['Item Type', 'POS Sell', 'Inventory', 'BOM / Use', 'Examples'];
  doc.setFillColor(15, 23, 42);
  doc.rect(326, cy, 484, 22, 'F');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  let hx = 334;
  headers.forEach((h, i) => {
    doc.text(h, hx, cy + 14);
    hx += colWidths[i];
  });
  cy += 22;

  ITEM_CLASSIFICATION_CHEATSHEET.forEach((row, i) => {
    doc.setFillColor(i % 2 === 0 ? 255 : 241, i % 2 === 0 ? 255 : 245, i % 2 === 0 ? 255 : 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(326, cy, 484, 34, 'FD');

    let rx = 334;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    doc.text(row.type, rx, cy + 20);
    rx += colWidths[0];

    doc.setTextColor(row.pos === 'Yes' ? 21 : 100, row.pos === 'Yes' ? 128 : 116, row.pos === 'Yes' ? 61 : 139);
    doc.text(row.pos, rx, cy + 20);
    rx += colWidths[1];

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(row.inventory, rx, cy + 20);
    rx += colWidths[2];

    doc.setTextColor(29, 78, 216);
    doc.text(row.bom, rx, cy + 20);
    rx += colWidths[3];

    doc.setTextColor(71, 85, 105);
    const exLines = doc.splitTextToSize(row.example, 172);
    doc.text(exLines, rx, cy + 14);

    cy += 34;
  });

  // Data Integrity Banner
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(147, 197, 253);
  doc.roundedRect(326, cy + 22, 484, 92, 6, 6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 58, 138);
  doc.text('Core Data Integrity & Multi-Branch Rules', 340, cy + 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 64, 175);
  doc.text(
    [
      '• Duplicate product names are automatically blocked across forms, duplicates, and Excel/CSV imports.',
      '• Every stock movement records previous/new base-unit quantities, cost, actor, and timestamp.',
      '• All pricing tiers, packaging barcodes, and role permissions remain isolated per branch and tenant.',
    ],
    340,
    cy + 58
  );

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`${orgName}  •  Operations Guide  •  Page ${totalPages} of ${totalPages}`, pageW - 32, pageH - 18, {
    align: 'right',
  });

  return doc;
}

function renderChapterPdfPage(
  doc: jsPDF,
  chapter: DocChapter,
  pageNumber: number,
  totalPages: number,
  orgName: string,
  pageW: number,
  pageH: number,
  snapshotImages?: Partial<Record<SnapshotScreenId, string>>
): void {
  doc.setFillColor(248, 250, 252);
  doc.rect(0, 0, pageW, pageH, 'F');

  // Top Header Bar
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 52, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.setTextColor(255, 255, 255);
  doc.text(`${chapter.chapterNumber}. ${chapter.title}`, 28, 32);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(147, 197, 253);
  doc.text(chapter.modulePath, pageW - 28, 32, { align: 'right' });

  // Left Column: Summary + Steps + Ledger Impact
  const leftX = 28;
  const leftW = 315;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  doc.setTextColor(71, 85, 105);
  const sumLines = doc.splitTextToSize(chapter.summary, leftW);
  doc.text(sumLines, leftX, 70);

  doc.setFont('courier', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 118, 110);
  doc.text(`Permissions: ${chapter.requiredPermissions}`, leftX, 102);

  const stepStartY = 116;
  const availableH = 380;
  const gap = 7;
  const stepCount = chapter.steps.length;
  const stepH = (availableH - gap * (stepCount - 1)) / stepCount;

  chapter.steps.forEach((step, idx) => {
    const sy = stepStartY + idx * (stepH + gap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(leftX, sy, leftW, stepH, 4, 4, 'FD');

    doc.setFillColor(37, 99, 235);
    doc.circle(leftX + 16, sy + 16, 9, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(String(step.stepNumber), leftX + 16, sy + 19, { align: 'center' });

    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(step.title, leftX + 32, sy + 16);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    const instLines = doc.splitTextToSize(step.instruction, leftW - 42);
    doc.text(instLines, leftX + 32, sy + 29);
  });

  // Ledger Impact Card
  doc.setFillColor(240, 253, 250);
  doc.setDrawColor(94, 234, 212);
  doc.roundedRect(leftX, 506, leftW, 56, 4, 4, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(17, 94, 89);
  doc.text('Ledger & Engine Impact:', leftX + 10, 520);
  doc.setFont('helvetica', 'normal');
  const impLines = doc.splitTextToSize(chapter.ledgerImpact, leftW - 20);
  doc.text(impLines, leftX + 10, 532);

  // Right Column: Annotated UI Snapshot Window
  const winX = 360;
  const winY = 64;
  const winW = pageW - winX - 28; // ~454pt
  const winH = 432;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(148, 163, 184);
  doc.roundedRect(winX, winY, winW, winH, 6, 6, 'FD');

  // Window Header
  doc.setFillColor(30, 41, 59);
  doc.rect(winX, winY, winW, 30, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(255, 255, 255);
  doc.text(`UI Snapshot: ${chapter.snapshotHeaderTitle}`, winX + 12, winY + 19);

  doc.setFillColor(37, 99, 235);
  doc.roundedRect(winX + winW - 130, winY + 6, 120, 18, 3, 3, 'F');
  doc.setFontSize(7.2);
  doc.text(chapter.snapshotHeaderAction.slice(0, 24), winX + winW - 70, winY + 17.5, {
    align: 'center',
  });

  // Regions or embedded UI screenshot
  const canvasX = winX + 6;
  const canvasY = winY + 34;
  const canvasW = winW - 12;
  const canvasH = winH - 40;

  const imgData = snapshotImages?.[chapter.id];
  if (imgData) {
    const imgW = canvasW - 4;
    const imgH = (imgW * 9) / 16; // 16:9 (~246pt)
    const imgX = canvasX + 2;
    const imgY = canvasY + 2;
    const format = imgData.startsWith('data:image/png') ? 'PNG' : 'JPEG';

    doc.setFillColor(15, 23, 42);
    doc.setDrawColor(203, 213, 225);
    doc.rect(imgX - 1, imgY - 1, imgW + 2, imgH + 2, 'FD');
    doc.addImage(imgData, format, imgX, imgY, imgW, imgH);

    // Draw red callout pins overlaid on the screenshot
    for (const pin of chapter.snapshotCallouts) {
      const cx = imgX + (pin.x / 100) * imgW;
      const cy = imgY + (pin.y / 100) * imgH;
      doc.setFillColor(220, 38, 38);
      doc.setDrawColor(255, 255, 255);
      doc.setLineWidth(1.2);
      doc.circle(cx, cy, 8.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      doc.text(String(pin.stepNumber), cx, cy + 2.8, { align: 'center' });
    }
    doc.setLineWidth(0.5);

    // Annotated Controls Legend beneath screenshot
    const legendY = imgY + imgH + 10;
    const legendH = Math.max(60, winY + winH - legendY - 8);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(imgX, legendY, imgW, legendH, 4, 4, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(30, 58, 138);
    doc.text('ANNOTATED SCREEN CONTROLS', imgX + 10, legendY + 14);

    const colWidth = (imgW - 24) / 2;
    chapter.steps.forEach((step, sIdx) => {
      const col = sIdx < 3 ? 0 : 1;
      const row = sIdx < 3 ? sIdx : sIdx - 3;
      const lx = imgX + 10 + col * (colWidth + 6);
      const ly = legendY + 28 + row * 34;

      doc.setFillColor(220, 38, 38);
      doc.circle(lx + 7, ly + 4, 7, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(255, 255, 255);
      doc.text(String(step.stepNumber), lx + 7, ly + 6.5, { align: 'center' });

      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text(step.title, lx + 18, ly + 6);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(71, 85, 105);
      const descLines = doc.splitTextToSize(step.instruction, colWidth - 20);
      doc.text(descLines.slice(0, 2), lx + 18, ly + 15);
    });
  } else {
    for (const reg of chapter.snapshotRegions) {
      const rx = canvasX + (reg.x / 100) * canvasW;
      const normY = Math.max(0, (reg.y - 10) / 90);
      const normH = reg.h / 90;
      const ry = canvasY + normY * canvasH;
      const rw = (reg.w / 100) * canvasW;
      const rh = normH * canvasH;

      const tc = getToneColors(reg.tone);
      const [fr, fg, fb] = hexToRgb(tc.fill);
      const [br, bg, bb] = hexToRgb(tc.border);
      const [tr, tg, tb] = hexToRgb(tc.titleColor);
      const [cr, cg, cb] = hexToRgb(tc.bodyColor);

      doc.setFillColor(fr, fg, fb);
      doc.setDrawColor(br, bg, bb);
      doc.roundedRect(rx, ry, rw, rh, 4, 4, 'FD');

      const padL = reg.calloutNumber ? 18 : 8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(tr, tg, tb);
      const tLines = doc.splitTextToSize(reg.title, Math.max(40, rw - padL - 8));
      doc.text(tLines.slice(0, 2), rx + padL, ry + 13);

      const bodyStartY = ry + 14 + Math.min(2, tLines.length) * 10;
      if (reg.subtitle) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.3);
        doc.setTextColor(cr, cg, cb);
        const sLines = doc.splitTextToSize(reg.subtitle, Math.max(40, rw - 16));
        doc.text(sLines.slice(0, 3), rx + 8, bodyStartY);
      } else if (reg.rows && reg.rows.length > 0) {
        doc.setFont('courier', 'normal');
        doc.setFontSize(6.9);
        doc.setTextColor(cr, cg, cb);
        const maxRows = Math.max(1, Math.floor((ry + rh - bodyStartY - 4) / 11));
        reg.rows.slice(0, maxRows).forEach((line, lIdx) => {
          const fitted = doc.splitTextToSize(line, Math.max(40, rw - 14));
          doc.text(fitted[0] || '', rx + 8, bodyStartY + lIdx * 11);
        });
      }

      if (reg.calloutNumber !== undefined) {
        doc.setFillColor(220, 38, 38);
        doc.setDrawColor(255, 255, 255);
        doc.circle(rx + 2, ry + 2, 9, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(255, 255, 255);
        doc.text(String(reg.calloutNumber), rx + 2, ry + 5, { align: 'center' });
      }
    }
  }

  // Pro Tip Box
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(191, 219, 254);
  doc.roundedRect(winX, 506, winW, 56, 4, 4, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(30, 58, 138);
  doc.text('Operational Tip:', winX + 10, 520);
  doc.setFont('helvetica', 'normal');
  const tipLines = doc.splitTextToSize(chapter.proTips.join(' '), winW - 20);
  doc.text(tipLines.slice(0, 3), winX + 10, 532);

  // Footer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${orgName}  •  Operations Guide  •  Page ${pageNumber} of ${totalPages}`,
    pageW - 28,
    pageH - 14,
    { align: 'right' }
  );
}

export async function downloadDocumentationPdf(
  options?: DocumentationExportOptions
): Promise<string> {
  const snapshotImages =
    options?.snapshotImages ??
    (typeof window !== 'undefined' ? await loadSnapshotDataUrisForBrowser() : undefined);
  const doc = buildDocumentationPdf({ ...options, snapshotImages });
  const safeBase =
    (options?.fileNameBase || 'SkymaxPOS_Operations_Documentation')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'SkymaxPOS_Operations_Documentation';
  const fileName = `${safeBase}.pdf`;
  doc.save(fileName);
  return fileName;
}
