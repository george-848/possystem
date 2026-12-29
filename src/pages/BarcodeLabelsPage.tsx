import React from 'react';
import { Barcode } from 'lucide-react';
import { BarcodePrintTab } from '../components/BarcodePrintTab';
import { PageHeader } from '../components/ui/EnterprisePrimitives';

export default function BarcodeLabelsPage() {
  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <PageHeader
          title="Barcode Labels"
          subtitle="Generate, preview, export, and print barcode and QR labels up to 16 digits from your catalog."
          breadcrumb="Catalog & Stock / Barcode Labels"
          icon={<Barcode className="w-5 h-5" />}
        />
      </div>

      <BarcodePrintTab />
    </div>
  );
}
