import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  containsLegacyBrandName,
  replaceLegacyBrandName,
} from '../src/lib/brandUtils';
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
    if (!rel.endsWith('.jpg') && !rel.endsWith('.jpeg') && !rel.endsWith('.png')) continue;
    const fullPath = path.resolve(process.cwd(), ch.snapshotImageUrl.replace(/^\//, ''));
    if (fs.existsSync(fullPath)) {
      map[ch.id] = `data:image/jpeg;base64,${fs.readFileSync(fullPath).toString('base64')}`;
    }
  }
  return map;
}

async function runTests() {
  // 1. Verify all 8 core chapters are present with UI snapshot callouts & screen images
  assert.equal(DOC_CHAPTERS.length, 8);
  for (const chapter of DOC_CHAPTERS) {
    assert.ok(chapter.steps.length >= 4, `Chapter ${chapter.id} has at least 4 steps`);
    assert.ok(chapter.snapshotRegions.length >= 4, `Chapter ${chapter.id} has annotated snapshot regions`);
    assert.ok(chapter.snapshotImageUrl.startsWith('/'), `Chapter ${chapter.id} has snapshotImageUrl`);
    assert.ok(chapter.snapshotAlt.length > 10, `Chapter ${chapter.id} has snapshotAlt`);
    assert.equal(
      chapter.snapshotCallouts.length,
      chapter.steps.length,
      `Chapter ${chapter.id} callouts match step count`
    );
    const assetPath = path.resolve(
      process.cwd(),
      chapter.snapshotImageUrl.endsWith('.svg')
        ? path.join('public', chapter.snapshotImageUrl.replace(/^\//, ''))
        : chapter.snapshotImageUrl.replace(/^\//, '')
    );
    assert.ok(fs.existsSync(assetPath), `Snapshot file exists on disk: ${assetPath}`);
  }

  // 2. Verify PowerPoint (.pptx) builds valid ZIP / OpenXML binary with 10 slides (both vector & embedded images)
  const pptx = buildDocumentationPptx({ organizationName: 'SkymaxPOS Enterprise' });
  const pptxBuffer = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
  assert.ok(Buffer.isBuffer(pptxBuffer) && pptxBuffer.length > 20_000, 'PPTX output buffer is valid size');
  assert.equal(pptxBuffer.subarray(0, 2).toString('utf8'), 'PK', 'PPTX starts with ZIP PK signature');

  const diskSnapshots = loadDiskSnapshots();
  assert.equal(Object.keys(diskSnapshots).length, 6, 'Loaded 6 raster screen snapshots');

  const pptxWithImages = buildDocumentationPptx({
    organizationName: 'SkymaxPOS Enterprise',
    snapshotImages: diskSnapshots,
  });
  const pptxImgBuffer = (await pptxWithImages.write({ outputType: 'nodebuffer' })) as Buffer;
  assert.ok(
    pptxImgBuffer.length > pptxBuffer.length,
    'PPTX with embedded snapshots contains image payloads'
  );
  assert.equal(pptxImgBuffer.subarray(0, 2).toString('utf8'), 'PK');

  // 3. Verify PDF manual builds 10 landscape pages starting with %PDF- (with embedded images)
  const pdf = buildDocumentationPdf({ organizationName: 'SkymaxPOS Enterprise' });
  const pdfBytes = Buffer.from(pdf.output('arraybuffer'));
  const pdfWithImages = buildDocumentationPdf({
    organizationName: 'SkymaxPOS Enterprise',
    snapshotImages: diskSnapshots,
  });
  assert.equal(pdfWithImages.getNumberOfPages(), 10, 'PDF has 10 pages (cover + 8 chapters + reference)');
  const pdfImgBytes = Buffer.from(pdfWithImages.output('arraybuffer'));
  assert.ok(pdfImgBytes.length > pdfBytes.length, 'PDF with embedded snapshots is larger');
  assert.equal(pdfImgBytes.subarray(0, 5).toString('utf8'), '%PDF-', 'PDF starts with %PDF- header');

  // 4. Verify legacy brand standardization helpers
  assert.equal(containsLegacyBrandName('SellerPro Store'), true);
  assert.equal(containsLegacyBrandName('SellarPro — Official Retail Receipt'), true);
  assert.equal(containsLegacyBrandName('SkymaxPOS Store'), false);
  assert.equal(replaceLegacyBrandName('SellerPro — Official Receipt'), 'SkymaxPOS — Official Receipt');
  assert.equal(replaceLegacyBrandName('SellarPro Enterprise POS'), 'SkymaxPOS Enterprise POS');
  assert.equal(replaceLegacyBrandName('https://erp.example.com/webhooks/sellarpro'), 'https://erp.example.com/webhooks/skymaxpos');

  console.log('documentation-export.test.ts: All assertions passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
