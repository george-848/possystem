import fs from 'node:fs';
import path from 'node:path';
import {
  DOC_CHAPTERS,
  type SnapshotScreenId,
} from '../src/lib/documentationData';
import {
  buildDocumentationPdf,
  buildDocumentationPptx,
} from '../src/lib/documentationExport';

function loadDiskSnapshots(): Partial<Record<SnapshotScreenId, string>> {
  const map: Partial<Record<SnapshotScreenId, string>> = {};
  for (const ch of DOC_CHAPTERS) {
    const rel = ch.snapshotImageUrl.replace(/^\//, '').toLowerCase();
    if (!rel.endsWith('.jpg') && !rel.endsWith('.jpeg') && !rel.endsWith('.png')) {
      continue;
    }
    const fullPath = path.resolve(process.cwd(), ch.snapshotImageUrl.replace(/^\//, ''));
    if (fs.existsSync(fullPath)) {
      const mime = rel.endsWith('.png') ? 'image/png' : 'image/jpeg';
      const b64 = fs.readFileSync(fullPath).toString('base64');
      map[ch.id] = `data:${mime};base64,${b64}`;
    }
  }
  return map;
}

async function main() {
  const outDir = path.resolve(process.cwd(), 'public', 'downloads');
  fs.mkdirSync(outDir, { recursive: true });

  const snapshotImages = loadDiskSnapshots();
  console.log(`Loaded ${Object.keys(snapshotImages).length} raster screen snapshots.`);

  const pptxPath = path.join(outDir, 'SkymaxPOS_Operations_Guide.pptx');
  const pdfPath = path.join(outDir, 'SkymaxPOS_Operations_Guide.pdf');

  const pptx = buildDocumentationPptx({
    organizationName: 'SkymaxPOS Enterprise POS',
    snapshotImages,
  });
  await pptx.writeFile({ fileName: pptxPath });

  const pdf = buildDocumentationPdf({
    organizationName: 'SkymaxPOS Enterprise POS',
    snapshotImages,
  });
  const pdfBuffer = Buffer.from(pdf.output('arraybuffer'));
  fs.writeFileSync(pdfPath, pdfBuffer);

  console.log(`Generated PPTX: ${pptxPath} (${fs.statSync(pptxPath).size} bytes)`);
  console.log(`Generated PDF:  ${pdfPath} (${fs.statSync(pdfPath).size} bytes)`);
}

main().catch((err) => {
  console.error('Failed to generate documentation files:', err);
  process.exit(1);
});
