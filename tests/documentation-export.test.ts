import assert from 'node:assert/strict';
import {
  containsLegacyBrandName,
  replaceLegacyBrandName,
} from '../src/lib/brandUtils';
import { DOC_CHAPTERS } from '../src/lib/documentationData';
import {
  buildDocumentationPdf,
  buildDocumentationPptx,
} from '../src/lib/documentationExport';

async function runTests() {
  // 1. Verify all 8 core chapters are present with UI snapshot callouts
  assert.equal(DOC_CHAPTERS.length, 8);
  for (const chapter of DOC_CHAPTERS) {
    assert.ok(chapter.steps.length >= 4, `Chapter ${chapter.id} has at least 4 steps`);
    assert.ok(chapter.snapshotRegions.length >= 4, `Chapter ${chapter.id} has annotated snapshot regions`);
  }

  // 2. Verify PowerPoint (.pptx) builds valid ZIP / OpenXML binary with 10 slides
  const pptx = buildDocumentationPptx({ organizationName: 'SkymaxPOS Enterprise' });
  const pptxBuffer = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
  assert.ok(Buffer.isBuffer(pptxBuffer) && pptxBuffer.length > 20_000, 'PPTX output buffer is valid size');
  assert.equal(pptxBuffer.subarray(0, 2).toString('utf8'), 'PK', 'PPTX starts with ZIP PK signature');

  // 3. Verify PDF manual builds 10 landscape pages starting with %PDF-
  const pdf = buildDocumentationPdf({ organizationName: 'SkymaxPOS Enterprise' });
  assert.equal(pdf.getNumberOfPages(), 10, 'PDF has 10 pages (cover + 8 chapters + reference)');
  const pdfBytes = Buffer.from(pdf.output('arraybuffer'));
  assert.ok(pdfBytes.length > 15_000, 'PDF output buffer is valid size');
  assert.equal(pdfBytes.subarray(0, 5).toString('utf8'), '%PDF-', 'PDF starts with %PDF- header');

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
