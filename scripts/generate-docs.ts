import fs from 'node:fs';
import path from 'node:path';
import {
  buildDocumentationPdf,
  buildDocumentationPptx,
} from '../src/lib/documentationExport';

async function main() {
  const outDir = path.resolve(process.cwd(), 'public', 'downloads');
  fs.mkdirSync(outDir, { recursive: true });

  const pptxPath = path.join(outDir, 'SellarPro_Operations_Guide.pptx');
  const pdfPath = path.join(outDir, 'SellarPro_Operations_Guide.pdf');

  const pptx = buildDocumentationPptx({
    organizationName: 'SellarPro Enterprise POS',
  });
  await pptx.writeFile({ fileName: pptxPath });

  const pdf = buildDocumentationPdf({
    organizationName: 'SellarPro Enterprise POS',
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
