import {
  encodeBarcodeValue,
  getBarcodeBarRuns,
  type BarcodeSymbology,
} from '../lib/barcodeGenerator';
import { formatMoney } from '../lib/money';
import type { Organization } from '../types/pos';

export interface BarcodeLabelItem {
  id: string;
  productName: string;
  code: string;
  sku: string;
  priceMinor: number;
  copies: number;
}

export type BarcodeLabelLayout = 'thermal_roll' | 'a4_3col' | 'a4_4col';

export interface BarcodeLabelConfig {
  symbology: BarcodeSymbology;
  layout: BarcodeLabelLayout;
  showBusinessName: boolean;
  showProductName: boolean;
  showPrice: boolean;
  showCodeText: boolean;
}

export function QrCodeSvg({
  value,
  className = 'w-14 h-14 mx-auto',
}: {
  value: string;
  className?: string;
}) {
  const encoded = encodeBarcodeValue(value, 'qr');
  const matrix = encoded.qrMatrix || [];
  const size = Math.max(1, matrix.length);

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className={className}
      role="img"
      aria-label={`QR code ${encoded.displayValue}`}
    >
      <rect x={0} y={0} width={size} height={size} fill="#ffffff" />
      {matrix.map((row, y) =>
        row.map((dark, x) =>
          dark ? (
            <rect key={`${x}_${y}`} x={x} y={y} width={1} height={1} fill="#000000" />
          ) : null
        )
      )}
    </svg>
  );
}

export function BarcodeSvg({
  value,
  symbology,
  className,
}: {
  value: string;
  symbology: BarcodeSymbology;
  className?: string;
}) {
  const encoded = encodeBarcodeValue(value, symbology);

  if (encoded.format === 'QR_CODE') {
    return (
      <QrCodeSvg
        value={encoded.displayValue}
        className={className || 'w-14 h-14 mx-auto'}
      />
    );
  }

  const runs = getBarcodeBarRuns(encoded.modules);
  const quietZone = 8;
  const totalWidth = encoded.modules.length + quietZone * 2;

  return (
    <svg
      viewBox={`0 0 ${totalWidth} 44`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      className={className || 'w-full h-11'}
      role="img"
      aria-label={`Barcode ${encoded.displayValue}`}
    >
      <rect x={0} y={0} width={totalWidth} height={44} fill="#ffffff" />
      {runs.map((run, idx) => (
        <rect
          key={idx}
          x={quietZone + run.x}
          y={2}
          width={run.w}
          height={40}
          fill="#000000"
        />
      ))}
    </svg>
  );
}

export function expandBarcodeLabels(
  items: BarcodeLabelItem[]
): Array<BarcodeLabelItem & { copyIndex: number }> {
  const expanded: Array<BarcodeLabelItem & { copyIndex: number }> = [];
  for (const item of items) {
    const count = Math.max(1, Math.min(100, Math.round(item.copies) || 1));
    for (let i = 0; i < count; i++) {
      expanded.push({ ...item, copyIndex: i });
    }
  }
  return expanded;
}

export function BarcodeLabelsSheet({
  organization,
  items,
  config,
  monochrome = true,
}: {
  organization: Organization | null;
  items: BarcodeLabelItem[];
  config: BarcodeLabelConfig;
  monochrome?: boolean;
}) {
  const sym = organization?.currencySymbol || 'GH₵';
  const businessName = organization?.businessName || 'Multi-Branch POS System';
  const labels = expandBarcodeLabels(items);

  if (labels.length === 0) {
    return (
      <div className="p-8 text-center text-xs text-slate-500">
        Add at least one product or custom code to preview printable barcode or QR labels.
      </div>
    );
  }

  const gridClass =
    config.layout === 'thermal_roll'
      ? 'max-w-[54mm] mx-auto grid grid-cols-1 gap-2.5 p-2'
      : config.layout === 'a4_4col'
        ? 'grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-4'
        : 'grid grid-cols-2 sm:grid-cols-3 gap-3 p-4';

  return (
    <div className={`bg-white ${monochrome ? 'text-black grayscale' : 'text-slate-900'}`}>
      <div className={gridClass}>
        {labels.map((label) => {
          const encoded = encodeBarcodeValue(label.code, config.symbology);
          const isQr = encoded.format === 'QR_CODE';
          const isLongCode = encoded.displayValue.length >= 14;
          return (
            <div
              key={`${label.id}_${label.copyIndex}_${config.symbology}`}
              className="border border-dashed border-slate-300 rounded px-2 py-2 flex flex-col items-center justify-between text-center bg-white break-inside-avoid"
            >
              {config.showBusinessName && (
                <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-600 truncate w-full">
                  {businessName}
                </p>
              )}
              {config.showProductName && (
                <p className="text-[10px] font-bold text-slate-950 truncate w-full mt-0.5">
                  {label.productName}
                </p>
              )}
              <div className={`w-full my-1 flex items-center justify-center ${isQr ? 'py-0.5' : ''}`}>
                <BarcodeSvg
                  value={label.code}
                  symbology={config.symbology}
                  className={
                    isQr
                      ? config.layout === 'a4_4col'
                        ? 'w-14 h-14'
                        : 'w-16 h-16'
                      : config.layout === 'a4_4col'
                        ? 'w-full h-9'
                        : 'w-full h-11'
                  }
                />
              </div>
              {config.showCodeText && (
                <p
                  className={`font-mono tabular-nums text-slate-800 truncate w-full ${
                    isLongCode ? 'text-[7.5px] tracking-normal' : 'text-[9px] tracking-wider'
                  }`}
                >
                  {encoded.displayValue}
                </p>
              )}
              {config.showPrice && (
                <p className="text-[11px] font-bold font-mono tabular-nums text-slate-950 mt-0.5">
                  {formatMoney(label.priceMinor, sym)}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function drawQrCodeOnPdf(
  doc: { setFillColor: (r: number, g: number, b: number) => void; rect: (x: number, y: number, w: number, h: number, style?: string) => void },
  matrix: boolean[][],
  centerX: number,
  topY: number,
  boxSize: number
) {
  const n = Math.max(1, matrix.length);
  const cell = boxSize / n;
  const startX = centerX - boxSize / 2;
  doc.setFillColor(0, 0, 0);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        doc.rect(startX + c * cell, topY + r * cell, cell + 0.02, cell + 0.02, 'F');
      }
    }
  }
}

export async function downloadBarcodeLabelsPdf(params: {
  organization: Organization | null;
  items: BarcodeLabelItem[];
  config: BarcodeLabelConfig;
}): Promise<void> {
  const { organization, items, config } = params;
  const labels = expandBarcodeLabels(items);
  if (labels.length === 0) return;

  const { jsPDF } = await import('jspdf');

  const sym = organization?.currencySymbol || 'GH₵';
  const businessName = organization?.businessName || 'Multi-Branch POS System';

  if (config.layout === 'thermal_roll') {
    const labelW = 50;
    const labelH = 30;
    const doc = new jsPDF({ unit: 'mm', format: [labelW, labelH], orientation: 'landscape' });

    labels.forEach((label, idx) => {
      if (idx > 0) doc.addPage([labelW, labelH], 'landscape');
      const encoded = encodeBarcodeValue(label.code, config.symbology);

      let y = 3.2;
      if (config.showBusinessName) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.5);
        doc.text(businessName.slice(0, 28), labelW / 2, y, { align: 'center' });
        y += 2.5;
      }
      if (config.showProductName) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.5);
        doc.text(label.productName.slice(0, 26), labelW / 2, y, { align: 'center' });
        y += 2.4;
      }

      const bottomReserved = (config.showCodeText ? 2.8 : 0) + (config.showPrice ? 3.2 : 0) + 1.8;
      const graphicH = Math.max(8, labelH - y - bottomReserved);

      if (encoded.format === 'QR_CODE' && encoded.qrMatrix) {
        const qrSize = Math.min(graphicH, 16);
        drawQrCodeOnPdf(doc, encoded.qrMatrix, labelW / 2, y + (graphicH - qrSize) / 2, qrSize);
        y += graphicH + 2.2;
      } else {
        const runs = getBarcodeBarRuns(encoded.modules);
        const barAreaW = labelW - 5;
        const modW = barAreaW / Math.max(1, encoded.modules.length);
        doc.setFillColor(0, 0, 0);
        for (const run of runs) {
          doc.rect(2.5 + run.x * modW, y, Math.max(0.12, run.w * modW), graphicH, 'F');
        }
        y += graphicH + 2.5;
      }

      if (config.showCodeText) {
        doc.setFont('courier', 'normal');
        doc.setFontSize(encoded.displayValue.length >= 14 ? 5.2 : 6);
        doc.text(encoded.displayValue.slice(0, 32), labelW / 2, y, { align: 'center' });
        y += 2.6;
      }
      if (config.showPrice) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.text(formatMoney(label.priceMinor, sym), labelW / 2, Math.min(labelH - 1.4, y), {
          align: 'center',
        });
      }
    });

    doc.save('barcode-labels-thermal.pdf');
    return;
  }

  const cols = config.layout === 'a4_4col' ? 4 : 3;
  const rowsPerPage = config.layout === 'a4_4col' ? 10 : 8;
  const perPage = cols * rowsPerPage;

  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 10;
  const marginY = 12;
  const gapX = 4;
  const gapY = 3.5;
  const cellW = (pageW - marginX * 2 - gapX * (cols - 1)) / cols;
  const cellH = (pageH - marginY * 2 - gapY * (rowsPerPage - 1)) / rowsPerPage;

  labels.forEach((label, idx) => {
    const indexOnPage = idx % perPage;
    if (idx > 0 && indexOnPage === 0) {
      doc.addPage('a4', 'portrait');
    }

    const col = indexOnPage % cols;
    const row = Math.floor(indexOnPage / cols);
    const x = marginX + col * (cellW + gapX);
    const y = marginY + row * (cellH + gapY);

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.rect(x, y, cellW, cellH);

    const encoded = encodeBarcodeValue(label.code, config.symbology);

    let cursorY = y + 3.8;
    if (config.showBusinessName) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.8);
      doc.setTextColor(71, 85, 105);
      doc.text(businessName.slice(0, cols === 4 ? 22 : 30), x + cellW / 2, cursorY, {
        align: 'center',
      });
      cursorY += 2.8;
    }
    if (config.showProductName) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(cols === 4 ? 6.6 : 7.6);
      doc.setTextColor(15, 23, 42);
      doc.text(label.productName.slice(0, cols === 4 ? 22 : 28), x + cellW / 2, cursorY, {
        align: 'center',
      });
      cursorY += 2.4;
    }

    const barMaxW = cellW - 6;
    const bottomReserved = (config.showCodeText ? 3.2 : 0) + (config.showPrice ? 3.8 : 0) + 1.8;
    const graphicH = Math.max(6, cellH - (cursorY - y) - bottomReserved);

    if (encoded.format === 'QR_CODE' && encoded.qrMatrix) {
      const qrSize = Math.min(graphicH, cellW - 10, cols === 4 ? 14 : 18);
      drawQrCodeOnPdf(
        doc,
        encoded.qrMatrix,
        x + cellW / 2,
        cursorY + (graphicH - qrSize) / 2,
        qrSize
      );
      cursorY += graphicH + 2.6;
    } else {
      const runs = getBarcodeBarRuns(encoded.modules);
      const modW = barMaxW / Math.max(1, encoded.modules.length);
      doc.setFillColor(0, 0, 0);
      for (const run of runs) {
        doc.rect(x + 3 + run.x * modW, cursorY, Math.max(0.12, run.w * modW), graphicH, 'F');
      }
      cursorY += graphicH + 2.8;
    }

    if (config.showCodeText) {
      doc.setFont('courier', 'normal');
      const isLong = encoded.displayValue.length >= 14;
      doc.setFontSize(cols === 4 ? (isLong ? 5 : 5.8) : isLong ? 5.8 : 6.6);
      doc.setTextColor(30, 41, 59);
      doc.text(encoded.displayValue.slice(0, 32), x + cellW / 2, cursorY, { align: 'center' });
      cursorY += 3.2;
    }
    if (config.showPrice) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(cols === 4 ? 7.5 : 8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(formatMoney(label.priceMinor, sym), x + cellW / 2, Math.min(y + cellH - 1.6, cursorY), {
        align: 'center',
      });
    }
  });

  doc.save(`barcode-labels-${config.layout}.pdf`);
}
