import { roundStockQty, computeBomComponentBaseQty } from './inventoryEngineMath';
import { formatDateTime, formatMoney } from './money';
import type {
  ManufacturingBom,
  ProductionRun,
  ProductionRunStatus,
} from '../types/pos';
import type { PrintDocumentPayload } from '../components/PrintOptionsModal';

export interface ProductionStageStep {
  key: ProductionRunStatus;
  label: string;
  shortLabel: string;
  stepNumber: number;
  state: 'done' | 'current' | 'upcoming' | 'cancelled';
}

export const ORDERED_PRODUCTION_STAGES: Array<{
  key: Exclude<ProductionRunStatus, 'cancelled'>;
  label: string;
  shortLabel: string;
  progressPercent: number;
}> = [
  { key: 'draft', label: 'Draft', shortLabel: 'Draft', progressPercent: 15 },
  {
    key: 'pending_approval',
    label: 'Pending Approval',
    shortLabel: 'Approval',
    progressPercent: 30,
  },
  { key: 'approved', label: 'Approved', shortLabel: 'Approved', progressPercent: 50 },
  { key: 'planned', label: 'Planned', shortLabel: 'Planned', progressPercent: 65 },
  { key: 'in_progress', label: 'In Progress', shortLabel: 'In Progress', progressPercent: 85 },
  { key: 'completed', label: 'Completed', shortLabel: 'Completed', progressPercent: 100 },
];

export function getProductionStageMeta(status?: ProductionRunStatus): {
  status: ProductionRunStatus;
  label: string;
  stepIndex: number;
  totalSteps: number;
  progressPercent: number;
  steps: ProductionStageStep[];
} {
  const effectiveStatus: ProductionRunStatus = status || 'completed';
  const totalSteps = ORDERED_PRODUCTION_STAGES.length;

  if (effectiveStatus === 'cancelled') {
    return {
      status: 'cancelled',
      label: 'Cancelled',
      stepIndex: 0,
      totalSteps,
      progressPercent: 0,
      steps: ORDERED_PRODUCTION_STAGES.map((stage, idx) => ({
        key: stage.key,
        label: stage.label,
        shortLabel: stage.shortLabel,
        stepNumber: idx + 1,
        state: 'cancelled',
      })),
    };
  }

  const activeIdx = Math.max(
    0,
    ORDERED_PRODUCTION_STAGES.findIndex((s) => s.key === effectiveStatus)
  );
  const currentStage = ORDERED_PRODUCTION_STAGES[activeIdx];

  return {
    status: effectiveStatus,
    label: currentStage.label,
    stepIndex: activeIdx + 1,
    totalSteps,
    progressPercent: currentStage.progressPercent,
    steps: ORDERED_PRODUCTION_STAGES.map((stage, idx) => {
      let state: ProductionStageStep['state'] = 'upcoming';
      if (effectiveStatus === 'completed') {
        state = 'done';
      } else if (idx < activeIdx) {
        state = 'done';
      } else if (idx === activeIdx) {
        state = 'current';
      }
      return {
        key: stage.key,
        label: stage.label,
        shortLabel: stage.shortLabel,
        stepNumber: idx + 1,
        state,
      };
    }),
  };
}

export function buildProductionOrderPrintPayload(params: {
  run: ProductionRun;
  bom?: ManufacturingBom;
  organizationName: string;
  currencySymbol: string;
  branchLabel?: string;
}): PrintDocumentPayload {
  const { run, bom, organizationName, currencySymbol, branchLabel } = params;
  const stageMeta = getProductionStageMeta(run.status);
  const plannedQuantity = roundStockQty(run.plannedQuantity ?? run.quantityProduced ?? 0);
  const producedQuantity = roundStockQty(run.quantityProduced ?? 0);
  const wastageQuantity = roundStockQty(run.wastageQuantity ?? 0);
  const unitCode = run.unitCode || bom?.outputUnitCode || 'UNIT';
  const batchYieldQuantity = roundStockQty(
    bom?.batchYieldQuantity && bom.batchYieldQuantity > 0
      ? bom.batchYieldQuantity
      : plannedQuantity || 1
  );
  const batchesMultiplier =
    batchYieldQuantity > 0 ? roundStockQty(plannedQuantity / batchYieldQuantity) : 1;

  const componentRows: Array<Array<string | number>> =
    bom && bom.components.length > 0
      ? bom.components.map((comp) => {
          const requiredBase = computeBomComponentBaseQty(comp, batchesMultiplier);
          const perBatchDisplay = `${comp.quantityPerUnit} ${comp.unitCode || 'BASE'}`;
          const requiredOrderQty = roundStockQty(comp.quantityPerUnit * batchesMultiplier);
          const estLineCostMinor = Math.round(requiredBase * (comp.unitCostMinor || 0));
          return [
            comp.sku || '—',
            `${comp.productName}${comp.isOptional ? ' (Optional)' : ''}`,
            perBatchDisplay,
            `${requiredOrderQty} ${comp.unitCode || 'BASE'}`,
            formatMoney(comp.unitCostMinor || 0, currencySymbol),
            formatMoney(estLineCostMinor, currencySymbol),
          ];
        })
      : [
          [
            '—',
            `${run.outputProductName} Materials Summary`,
            '—',
            `${plannedQuantity} ${unitCode}`,
            '—',
            formatMoney(run.materialCostMinor || 0, currencySymbol),
          ],
        ];

  const materialCostFormatted = formatMoney(run.materialCostMinor || 0, currencySymbol);
  const overheadCostFormatted = formatMoney(run.overheadCostMinor || 0, currencySymbol);
  const totalCostFormatted = formatMoney(run.totalCostMinor || 0, currencySymbol);

  const stageSummaryText =
    stageMeta.status === 'cancelled'
      ? 'Cancelled'
      : `Stage ${stageMeta.stepIndex}/${stageMeta.totalSteps}: ${stageMeta.label} (${stageMeta.progressPercent}%)`;

  return {
    kind: 'production_order',
    title: `Production Order ${run.runNumber}`,
    subtitle: `${run.outputProductName} · ${stageSummaryText}`,
    organizationName,
    branchLabel,
    summaryItems: [
      { label: 'Current Stage & Progress', value: stageSummaryText },
      { label: 'Planned Output', value: `${plannedQuantity} ${unitCode}` },
      {
        label: 'Produced / Wastage',
        value: `${producedQuantity} / ${wastageQuantity} ${unitCode}`,
      },
      { label: 'Total Production Cost', value: totalCostFormatted },
    ],
    productionOrderData: {
      orderNumber: run.runNumber,
      createdAtLabel: formatDateTime(run.createdAt),
      updatedAtLabel: run.updatedAt ? formatDateTime(run.updatedAt) : undefined,
      outputProductName: run.outputProductName,
      outputSku: bom?.outputSku,
      unitCode,
      bomVersion: bom?.version || 1,
      workflowTypeLabel:
        bom?.workflowType === 'sale_deduction'
          ? 'POS Sale Auto-Deduction (Recipe)'
          : 'Batch Production / Assembly BOM',
      batchYieldQuantity,
      batchesMultiplier,
      status: stageMeta.status,
      stageLabel: stageMeta.label,
      stepIndex: stageMeta.stepIndex,
      totalSteps: stageMeta.totalSteps,
      progressPercent: stageMeta.progressPercent,
      stages: stageMeta.steps,
      plannedQuantity,
      producedQuantity,
      wastageQuantity,
      materialCostFormatted,
      overheadCostFormatted,
      totalCostFormatted,
      batchNumber: run.batchNumber,
      expiryDate: run.expiryDate,
      notes: run.notes,
    },
    tableData: {
      filename: `production_order_${run.runNumber.toLowerCase()}`,
      headers: [
        'SKU',
        'Material / Component',
        'Qty / Batch',
        'Order Qty',
        'Unit Cost',
        'Est. Line Cost',
      ],
      rows: componentRows,
      footerNote: `Material Cost: ${materialCostFormatted} · Overhead: ${overheadCostFormatted} · Total Cost: ${totalCostFormatted}${
        run.batchNumber ? ` · Batch #: ${run.batchNumber}` : ''
      }${run.expiryDate ? ` · Expiry: ${run.expiryDate}` : ''}`,
    },
  };
}

export function buildProductionSchedulePrintPayload(params: {
  runs: ProductionRun[];
  boms: ManufacturingBom[];
  organizationName: string;
  currencySymbol: string;
  branchLabel?: string;
}): PrintDocumentPayload {
  const { runs, boms, organizationName, currencySymbol, branchLabel } = params;
  const bomById = new Map(boms.map((b) => [b.bomId, b]));

  const completedCount = runs.filter(
    (r) => !r.status || r.status === 'completed'
  ).length;
  const activeCount = runs.filter(
    (r) => r.status && r.status !== 'completed' && r.status !== 'cancelled'
  ).length;
  const totalCostMinor = runs.reduce((sum, r) => sum + (r.totalCostMinor || 0), 0);

  return {
    kind: 'report',
    title: 'Production Orders & Stage Progress Schedule',
    subtitle: `${runs.length} production order(s) tracked across Draft, Approval, Planned, In Progress & Completed stages`,
    organizationName,
    branchLabel,
    summaryItems: [
      { label: 'Total Orders', value: String(runs.length) },
      { label: 'Active / In Queue', value: String(activeCount) },
      { label: 'Completed Runs', value: String(completedCount) },
      { label: 'Total Production Cost', value: formatMoney(totalCostMinor, currencySymbol) },
    ],
    tableData: {
      filename: 'production_orders_stage_progress',
      headers: [
        'Order #',
        'Finished Product',
        'Stage',
        'Progress',
        'Planned',
        'Produced / Wastage',
        'Batch / Expiry',
        'Total Cost',
      ],
      rows: runs.map((run) => {
        const meta = getProductionStageMeta(run.status);
        const bom = bomById.get(run.bomId);
        const unit = run.unitCode || bom?.outputUnitCode || 'UNIT';
        const planned = roundStockQty(run.plannedQuantity ?? run.quantityProduced ?? 0);
        const produced = roundStockQty(run.quantityProduced ?? 0);
        const wastage = roundStockQty(run.wastageQuantity ?? 0);
        return [
          run.runNumber,
          run.outputProductName,
          meta.label,
          meta.status === 'cancelled'
            ? 'Stopped'
            : `${meta.stepIndex}/${meta.totalSteps} (${meta.progressPercent}%)`,
          `${planned} ${unit}`,
          `${produced} / ${wastage} ${unit}`,
          run.batchNumber
            ? `${run.batchNumber}${run.expiryDate ? ` (${run.expiryDate})` : ''}`
            : '—',
          formatMoney(run.totalCostMinor || 0, currencySymbol),
        ];
      }),
      footerNote:
        'Stages flow from Draft -> Pending Approval -> Approved -> Planned -> In Progress -> Completed.',
    },
  };
}
