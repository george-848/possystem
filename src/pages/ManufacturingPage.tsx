import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  DollarSign,
  Edit2,
  Factory,
  Play,
  Plus,
  Printer,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PrintOptionsModal, type PrintDocumentPayload } from '../components/PrintOptionsModal';
import { KpiCard, PageHeader, StatusBadge } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import {
  computeBomCostAndAvailability,
  ITEM_CLASSIFICATION_LABELS,
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatDateTime, formatMoney, toMinorUnits } from '../lib/money';
import {
  buildProductionOrderPrintPayload,
  buildProductionSchedulePrintPayload,
  getProductionStageMeta,
} from '../lib/productionPrint';
import {
  createManufacturingBom,
  createProductionOrder,
  deleteInactiveManufacturingBom,
  executeProductionRun,
  transitionProductionOrderStatus,
  updateManufacturingBom,
} from '../services/enterpriseService';
import type {
  BomComponent,
  BomWorkflowType,
  ManufacturingBom,
  ProductionRun,
  ProductionRunStatus,
} from '../types/pos';

interface BomDraftRow {
  productId: string;
  unitCode: string;
  conversionFactor: number;
  quantityPerUnit: string;
  isOptional: boolean;
}

export default function ManufacturingPage() {
  const { organization, activeBranchId, activeBranch, authorizedBranches, hasPermission } = useAuth();
  const { manufacturingBoms, productionRuns, products, branchInventory } = useData();
  const { notify } = useToast();

  const sym = organization?.currencySymbol || 'GH₵';
  const canManage = hasPermission('manufacturing.manage');
  const [tab, setTab] = useState<'boms' | 'runs'>('boms');
  const [printOpen, setPrintOpen] = useState(false);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);
  const [pendingPrintRunId, setPendingPrintRunId] = useState<string | null>(null);
  const printOnCreateRef = React.useRef(false);

  // BOM Create / Edit Modal state
  const [bomModalOpen, setBomModalOpen] = useState(false);
  const [editingBom, setEditingBom] = useState<ManufacturingBom | null>(null);
  const [outputProductId, setOutputProductId] = useState('');
  const [outputUnitCode, setOutputUnitCode] = useState('');
  const [workflowType, setWorkflowType] = useState<BomWorkflowType>('production_bom');
  const [bomVersion, setBomVersion] = useState('1');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [isDefaultBom, setIsDefaultBom] = useState(true);
  const [batchYieldQty, setBatchYieldQty] = useState('1');
  const [overheadCostStr, setOverheadCostStr] = useState('0');
  const [bomNotes, setBomNotes] = useState('');
  const [bomRows, setBomRows] = useState<BomDraftRow[]>([
    { productId: '', unitCode: 'PCS', conversionFactor: 1, quantityPerUnit: '1', isOptional: false },
  ]);
  const [savingBom, setSavingBom] = useState(false);

  // Production Order Create / Direct Execute Modal state
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [runMode, setRunMode] = useState<'order' | 'execute_now'>('order');
  const [initialOrderStatus, setInitialOrderStatus] =
    useState<Extract<ProductionRunStatus, 'draft' | 'pending_approval' | 'planned' | 'in_progress'>>('planned');
  const [selectedBomId, setSelectedBomId] = useState('');
  const [batchesCount, setBatchesCount] = useState('1');
  const [directWastageQty, setDirectWastageQty] = useState('0');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [runningProd, setRunningProd] = useState(false);

  // Complete Production Order Modal state
  const [completeTarget, setCompleteTarget] = useState<ProductionRun | null>(null);
  const [actualOutputStr, setActualOutputStr] = useState('1');
  const [wastageStr, setWastageStr] = useState('0');
  const [completeBatchNum, setCompleteBatchNum] = useState('');
  const [completeExpiry, setCompleteExpiry] = useState('');
  const [completeNotes, setCompleteNotes] = useState('');
  const [transitioningId, setTransitioningId] = useState<string | null>(null);
  const [deleteBomTarget, setDeleteBomTarget] = useState<ManufacturingBom | null>(null);
  const [deletingBom, setDeletingBom] = useState(false);

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const componentCandidateProducts = useMemo(() => {
    return products.filter((p) => normalizeProduct(p).isBomComponent);
  }, [products]);

  const invCostMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of branchInventory) {
      if (inv.branchId === activeBranchId) {
        map.set(inv.productId, inv.costPriceMinor);
      }
    }
    return map;
  }, [branchInventory, activeBranchId]);

  const openCreateBomModal = () => {
    setEditingBom(null);
    setOutputProductId('');
    setOutputUnitCode('');
    setWorkflowType('production_bom');
    setBomVersion('1');
    setEffectiveDate(new Date().toISOString().slice(0, 10));
    setIsDefaultBom(true);
    setBatchYieldQty('1');
    setOverheadCostStr('0');
    setBomNotes('');
    setBomRows([
      { productId: '', unitCode: 'PCS', conversionFactor: 1, quantityPerUnit: '1', isOptional: false },
    ]);
    setBomModalOpen(true);
  };

  const openEditBomModal = (bom: ManufacturingBom) => {
    setEditingBom(bom);
    setOutputProductId(bom.outputProductId);
    const outProd = productMap.get(bom.outputProductId);
    const normOut = outProd ? normalizeProduct(outProd) : null;
    setOutputUnitCode(bom.outputUnitCode || normOut?.baseUnit || 'PCS');
    setWorkflowType(bom.workflowType || 'production_bom');
    setBomVersion(String(bom.version || 1));
    setEffectiveDate(bom.effectiveDate || '');
    setIsDefaultBom(bom.isDefault ?? true);
    setBatchYieldQty(String(bom.batchYieldQuantity || 1));
    setOverheadCostStr(((bom.overheadCostMinor || 0) / 100).toFixed(2));
    setBomNotes(bom.notes || '');
    setBomRows(
      bom.components.map((c) => {
        const cp = productMap.get(c.productId);
        const norm = cp ? normalizeProduct(cp) : null;
        return {
          productId: c.productId,
          unitCode: c.unitCode || norm?.baseUnit || 'PCS',
          conversionFactor: c.conversionFactor && c.conversionFactor > 0 ? c.conversionFactor : 1,
          quantityPerUnit: String(c.quantityPerUnit),
          isOptional: Boolean(c.isOptional),
        };
      })
    );
    setBomModalOpen(true);
  };

  const handleOutputProductChange = (prodId: string) => {
    setOutputProductId(prodId);
    const prod = productMap.get(prodId);
    if (prod) {
      const norm = normalizeProduct(prod);
      setOutputUnitCode(norm.baseUnit);
    } else {
      setOutputUnitCode('');
    }
  };

  const handleComponentProductChange = (idx: number, prodId: string) => {
    const prod = productMap.get(prodId);
    const norm = prod ? normalizeProduct(prod) : null;
    const defaultUnit = norm?.units.find((u) => u.isActive) || norm?.units[0];
    setBomRows((prev) =>
      prev.map((r, i) =>
        i === idx
          ? {
              ...r,
              productId: prodId,
              unitCode: defaultUnit?.unitCode || norm?.baseUnit || 'PCS',
              conversionFactor: defaultUnit?.conversionFactor || 1,
            }
          : r
      )
    );
  };

  const handleComponentUnitChange = (idx: number, unitCode: string) => {
    setBomRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        const prod = productMap.get(r.productId);
        const norm = prod ? normalizeProduct(prod) : null;
        const matched = norm?.units.find((u) => u.unitCode === unitCode);
        return {
          ...r,
          unitCode,
          conversionFactor: matched?.conversionFactor || 1,
        };
      })
    );
  };

  const draftBomPreview = useMemo(() => {
    const components: BomComponent[] = [];
    for (const row of bomRows) {
      const compProd = productMap.get(row.productId);
      if (!compProd || compProd.productId === outputProductId) continue;
      const qty = Number(row.quantityPerUnit);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      components.push({
        productId: compProd.productId,
        productName: compProd.name,
        sku: compProd.sku,
        unitCode: row.unitCode,
        conversionFactor: row.conversionFactor || 1,
        quantityPerUnit: roundStockQty(qty),
        unitCostMinor: invCostMap.get(compProd.productId) ?? compProd.costPriceMinor,
        isOptional: row.isOptional,
      });
    }
    const yieldNum = Math.max(0.0001, Number(batchYieldQty) || 1);
    const overheadMinor = toMinorUnits(overheadCostStr || '0');
    const mockBom: ManufacturingBom = {
      bomId: editingBom?.bomId || 'draft',
      organizationId: organization?.organizationId || '',
      outputProductId,
      outputProductName: productMap.get(outputProductId)?.name || 'Output',
      workflowType,
      batchYieldQuantity: yieldNum,
      overheadCostMinor: overheadMinor,
      estimatedUnitCostMinor: 0,
      components,
      status: 'active',
      createdBy: 'preview',
    };
    return computeBomCostAndAvailability({
      bom: mockBom,
      products,
      branchInventory,
      branchId: activeBranchId,
    });
  }, [
    bomRows,
    productMap,
    outputProductId,
    invCostMap,
    batchYieldQty,
    overheadCostStr,
    editingBom,
    organization,
    workflowType,
    products,
    branchInventory,
    activeBranchId,
  ]);

  const handleSaveBom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !outputProductId) return;
    const outputProd = productMap.get(outputProductId);
    if (!outputProd) {
      notify('error', 'Output Product Required', 'Select a valid finished product.');
      return;
    }

    const components: BomComponent[] = [];
    for (const row of bomRows) {
      const compProd = productMap.get(row.productId);
      if (!compProd || compProd.productId === outputProductId) continue;
      const qty = Number(row.quantityPerUnit);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      components.push({
        productId: compProd.productId,
        productName: compProd.name,
        sku: compProd.sku,
        unitCode: row.unitCode,
        conversionFactor: row.conversionFactor || 1,
        quantityPerUnit: roundStockQty(qty),
        unitCostMinor: invCostMap.get(compProd.productId) ?? compProd.costPriceMinor,
        isOptional: row.isOptional,
      });
    }

    if (components.length === 0) {
      notify(
        'error',
        'Components Required',
        'Select at least one component distinct from the finished good with a positive quantity.'
      );
      return;
    }

    const parsedYield = Number(batchYieldQty);
    if (!Number.isFinite(parsedYield) || parsedYield <= 0) {
      notify('error', 'Invalid Yield', 'Batch yield quantity must be greater than zero.');
      return;
    }

    setSavingBom(true);
    try {
      if (editingBom) {
        await updateManufacturingBom(editingBom.bomId, {
          outputUnitCode: outputUnitCode || normalizeProduct(outputProd).baseUnit,
          workflowType,
          version: Math.max(1, Math.round(Number(bomVersion) || 1)),
          effectiveDate: effectiveDate.trim() || undefined,
          isDefault: isDefaultBom,
          batchYieldQuantity: roundStockQty(parsedYield),
          overheadCostMinor: toMinorUnits(overheadCostStr || '0'),
          components,
          notes: bomNotes.trim() || undefined,
          status: editingBom.status,
        });
        notify('success', 'BOM Updated', `Updated recipe v${bomVersion} for ${outputProd.name}.`);
      } else {
        await createManufacturingBom({
          organizationId: organization.organizationId,
          outputProductId: outputProd.productId,
          outputProductName: outputProd.name,
          outputSku: outputProd.sku,
          outputUnitCode: outputUnitCode || normalizeProduct(outputProd).baseUnit,
          workflowType,
          version: Math.max(1, Math.round(Number(bomVersion) || 1)),
          effectiveDate: effectiveDate.trim() || undefined,
          isDefault: isDefaultBom,
          batchYieldQuantity: roundStockQty(parsedYield),
          overheadCostMinor: toMinorUnits(overheadCostStr || '0'),
          components,
          notes: bomNotes.trim() || undefined,
        });
        notify('success', 'BOM Created', `Recipe created for ${outputProd.name}.`);
      }
      setBomModalOpen(false);
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save BOM.');
    } finally {
      setSavingBom(false);
    }
  };

  const handleToggleBomStatus = async (bom: ManufacturingBom) => {
    try {
      await updateManufacturingBom(bom.bomId, {
        outputUnitCode: bom.outputUnitCode,
        workflowType: bom.workflowType,
        version: bom.version,
        effectiveDate: bom.effectiveDate,
        isDefault: bom.isDefault,
        batchYieldQuantity: bom.batchYieldQuantity,
        overheadCostMinor: bom.overheadCostMinor,
        components: bom.components,
        notes: bom.notes,
        status: bom.status === 'active' ? 'inactive' : 'active',
      });
      notify(
        'success',
        'Recipe Status Updated',
        `${bom.outputProductName} recipe marked ${bom.status === 'active' ? 'inactive' : 'active'}.`
      );
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update BOM status.');
    }
  };

  const handleConfirmDeleteBom = async () => {
    if (!organization || !deleteBomTarget) return;
    setDeletingBom(true);
    try {
      await deleteInactiveManufacturingBom({
        bomId: deleteBomTarget.bomId,
        organizationId: organization.organizationId,
      });
      notify(
        'success',
        'BOM Recipe Deleted',
        `Recipe for "${deleteBomTarget.outputProductName}" permanently deleted.`
      );
      setDeleteBomTarget(null);
    } catch (err) {
      notify(
        'error',
        'Delete Failed',
        err instanceof Error ? err.message : 'Unable to permanently delete BOM recipe.'
      );
    } finally {
      setDeletingBom(false);
    }
  };

  const openRunModal = (bomId?: string, mode: 'order' | 'execute_now' = 'order') => {
    const activeBoms = manufacturingBoms.filter((b) => b.status === 'active');
    setSelectedBomId(bomId || activeBoms[0]?.bomId || manufacturingBoms[0]?.bomId || '');
    setRunMode(mode);
    setInitialOrderStatus('planned');
    setBatchesCount('1');
    setDirectWastageQty('0');
    setBatchNumber('');
    setExpiryDate('');
    setOrderNotes('');
    setRunModalOpen(true);
  };

  const handleSubmitOrderOrRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId || !selectedBomId) return;
    const batches = Number(batchesCount);
    if (!Number.isFinite(batches) || batches <= 0) {
      notify('error', 'Invalid Multiplier', 'Batches multiplier must be greater than zero.');
      return;
    }

    setRunningProd(true);
    try {
      if (runMode === 'execute_now') {
        const wastageNum = Math.max(0, Number(directWastageQty) || 0);
        await executeProductionRun({
          organizationId: organization.organizationId,
          branchId: activeBranchId,
          bomId: selectedBomId,
          batchesCount: roundStockQty(batches),
          wastageQuantity: wastageNum > 0 ? roundStockQty(wastageNum) : undefined,
          batchNumber: batchNumber.trim() || undefined,
          expiryDate: expiryDate.trim() || undefined,
        });
        notify(
          'success',
          'Production Completed',
          'Raw materials deducted and finished stock received into branch inventory.'
        );
      } else {
        const printRequested = printOnCreateRef.current;
        printOnCreateRef.current = false;
        const createdRunId = await createProductionOrder({
          organizationId: organization.organizationId,
          branchId: activeBranchId,
          bomId: selectedBomId,
          batchesCount: roundStockQty(batches),
          initialStatus: initialOrderStatus,
          batchNumber: batchNumber.trim() || undefined,
          expiryDate: expiryDate.trim() || undefined,
          notes: orderNotes.trim() || undefined,
        });
        notify(
          'success',
          'Production Order Created',
          `Production order scheduled (${initialOrderStatus.replace(/_/g, ' ')}). Raw materials will be deducted upon completion.`
        );
        setTab('runs');
        if (printRequested && createdRunId) {
          setPendingPrintRunId(createdRunId);
        }
      }
      setRunModalOpen(false);
    } catch (err) {
      printOnCreateRef.current = false;
      notify(
        'error',
        runMode === 'execute_now' ? 'Production Blocked' : 'Order Creation Failed',
        err instanceof Error ? err.message : 'Unable to process production.'
      );
    } finally {
      setRunningProd(false);
    }
  };

  const handleOrderTransition = async (
    run: ProductionRun,
    targetStatus: ProductionRunStatus
  ) => {
    if (!organization) return;
    setTransitioningId(run.runId);
    try {
      await transitionProductionOrderStatus({
        runId: run.runId,
        organizationId: organization.organizationId,
        targetStatus,
      });
      notify(
        'success',
        'Order Updated',
        `${run.runNumber} moved to ${targetStatus.replace(/_/g, ' ')}.`
      );
    } catch (err) {
      notify(
        'error',
        'Transition Failed',
        err instanceof Error ? err.message : 'Unable to update production order.'
      );
    } finally {
      setTransitioningId(null);
    }
  };

  const openCompleteOrderModal = (run: ProductionRun) => {
    setCompleteTarget(run);
    setActualOutputStr(String(run.plannedQuantity || run.quantityProduced || 1));
    setWastageStr(String(run.wastageQuantity || 0));
    setCompleteBatchNum(run.batchNumber || '');
    setCompleteExpiry(run.expiryDate || '');
    setCompleteNotes(run.notes || '');
  };

  const handleCompleteProductionOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !completeTarget) return;
    const actualQty = Number(actualOutputStr);
    const wastageQty = Math.max(0, Number(wastageStr) || 0);
    if (!Number.isFinite(actualQty) || actualQty <= 0) {
      notify('error', 'Invalid Output', 'Actual output quantity must be greater than zero.');
      return;
    }

    setTransitioningId(completeTarget.runId);
    try {
      await transitionProductionOrderStatus({
        runId: completeTarget.runId,
        organizationId: organization.organizationId,
        targetStatus: 'completed',
        actualOutputQuantity: roundStockQty(actualQty),
        wastageQuantity: roundStockQty(wastageQty),
        batchNumber: completeBatchNum.trim() || undefined,
        expiryDate: completeExpiry.trim() || undefined,
        notes: completeNotes.trim() || undefined,
      });
      notify(
        'success',
        'Production Order Completed',
        `Deducted recipe components and added +${roundStockQty(actualQty)} units to branch stock.`
      );
      setCompleteTarget(null);
    } catch (err) {
      notify(
        'error',
        'Completion Failed',
        err instanceof Error ? err.message : 'Unable to complete production order.'
      );
    } finally {
      setTransitioningId(null);
    }
  };

  const completedRuns = useMemo(
    () => productionRuns.filter((r) => r.status === 'completed' || !r.status),
    [productionRuns]
  );

  const totalUnitsProduced = useMemo(
    () => completedRuns.reduce((s, r) => s + r.quantityProduced, 0),
    [completedRuns]
  );

  const totalProductionCostMinor = useMemo(
    () => completedRuns.reduce((s, r) => s + r.totalCostMinor, 0),
    [completedRuns]
  );

  const activeBomsCount = useMemo(
    () => manufacturingBoms.filter((b) => b.status === 'active').length,
    [manufacturingBoms]
  );

  const bomMap = useMemo(
    () => new Map(manufacturingBoms.map((b) => [b.bomId, b])),
    [manufacturingBoms]
  );

  const branchLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of authorizedBranches) {
      map.set(b.branchId, `${b.branchCode} — ${b.branchName}`);
    }
    if (activeBranch) {
      map.set(activeBranch.branchId, `${activeBranch.branchCode} — ${activeBranch.branchName}`);
    }
    return map;
  }, [authorizedBranches, activeBranch]);

  const handlePrintProductionOrder = React.useCallback(
    (run: ProductionRun) => {
      if (!organization) return;
      const payload = buildProductionOrderPrintPayload({
        run,
        bom: bomMap.get(run.bomId),
        organizationName: organization.businessName,
        currencySymbol: sym,
        branchLabel: branchLabelById.get(run.branchId) || run.branchId,
      });
      setPrintDoc(payload);
      setPrintOpen(true);
    },
    [organization, bomMap, sym, branchLabelById]
  );

  const handlePrintOrdersSchedule = () => {
    if (!organization) return;
    const branchLabel = activeBranch
      ? `${activeBranch.branchCode} — ${activeBranch.branchName}`
      : undefined;
    const payload = buildProductionSchedulePrintPayload({
      runs: productionRuns,
      boms: manufacturingBoms,
      organizationName: organization.businessName,
      currencySymbol: sym,
      branchLabel,
    });
    setPrintDoc(payload);
    setPrintOpen(true);
  };

  React.useEffect(() => {
    if (!pendingPrintRunId) return;
    const found = productionRuns.find((r) => r.runId === pendingPrintRunId);
    if (found) {
      setPendingPrintRunId(null);
      handlePrintProductionOrder(found);
    }
  }, [pendingPrintRunId, productionRuns, handlePrintProductionOrder]);

  const runStatusTone = (
    status?: ProductionRunStatus
  ): 'success' | 'blue' | 'warning' | 'danger' | 'neutral' => {
    switch (status) {
      case 'completed':
        return 'success';
      case 'in_progress':
      case 'approved':
        return 'blue';
      case 'pending_approval':
      case 'planned':
        return 'warning';
      case 'cancelled':
        return 'danger';
      default:
        return 'neutral';
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manufacturing, Recipes & Production (BOM)"
        subtitle="Manage POS sale recipes & production BOMs, inspect ingredient availability, and run staged production orders."
        breadcrumb="Operations / Manufacturing"
        icon={<Factory className="w-5 h-5" />}
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={openCreateBomModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#16A34A] hover:bg-emerald-700 text-white shadow-xs transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Create BOM Recipe
              </button>
              <button
                type="button"
                disabled={manufacturingBoms.length === 0}
                onClick={() => openRunModal(undefined, 'order')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-xs transition-colors disabled:opacity-40 cursor-pointer"
              >
                <ClipboardCheck className="w-3.5 h-3.5" /> New Production Order
              </button>
            </div>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiCard
          title="Active BOM Recipes"
          value={activeBomsCount.toLocaleString()}
          icon={<Factory className="w-4 h-4" />}
          iconTone="navy"
          subtitle={`${manufacturingBoms.length} total configured recipes`}
        />
        <KpiCard
          title="Total Units Produced"
          value={totalUnitsProduced.toLocaleString()}
          icon={<Boxes className="w-4 h-4" />}
          iconTone="teal"
          subtitle={`${completedRuns.length} completed / ${productionRuns.length} total orders`}
        />
        <KpiCard
          title="Cumulative Production Cost"
          value={formatMoney(totalProductionCostMinor, sym)}
          icon={<DollarSign className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Materials & overhead absorbed"
        />
      </div>

      <div className="flex items-center gap-1 border-b border-[#E2E8F0] dark:border-slate-800 overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab('boms')}
          className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'boms'
              ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
          }`}
        >
          BOM Recipes ({manufacturingBoms.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('runs')}
          className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'runs'
              ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
          }`}
        >
          Production Orders &amp; Runs ({productionRuns.length})
        </button>
      </div>

      {tab === 'boms' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {manufacturingBoms.length === 0 ? (
            <div className="col-span-full api-glass-card p-10 text-center text-xs text-slate-600 dark:text-slate-400">
              <Factory className="w-8 h-8 mx-auto text-[#2563EB] dark:text-blue-400 mb-2" />
              No Bill of Materials recipes yet. Create a recipe linking raw materials or packaging to a finished product.
            </div>
          ) : (
            manufacturingBoms.map((bom) => {
              const bomEval = computeBomCostAndAvailability({
                bom,
                products,
                branchInventory,
                branchId: activeBranchId,
              });
              const workflowLabel =
                bom.workflowType === 'sale_deduction' ? 'POS Sale Recipe' : 'Production BOM';
              return (
                <div
                  key={bom.bomId}
                  className="api-glass-card corp-card-hover p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="font-bold text-sm text-[#172033] dark:text-white">
                          {bom.outputProductName}
                        </h3>
                        <StatusBadge tone={bom.workflowType === 'sale_deduction' ? 'blue' : 'neutral'}>
                          {workflowLabel}
                        </StatusBadge>
                        {bom.status !== 'active' && (
                          <StatusBadge tone="danger">Inactive</StatusBadge>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                        v{bom.version || 1}
                        {bom.effectiveDate ? ` · Eff. ${bom.effectiveDate}` : ''} · Yield:{' '}
                        <span className="font-mono font-semibold text-[#172033] dark:text-slate-200">
                          {bom.batchYieldQuantity} {bom.outputUnitCode || 'UNIT'}
                        </span>{' '}
                        / batch · Overhead:{' '}
                        <span className="font-mono">{formatMoney(bom.overheadCostMinor, sym)}</span>
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="inline-block text-xs font-mono font-bold tabular-nums bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800/60 px-2.5 py-1 rounded-lg">
                        Est. {formatMoney(bomEval.estimatedUnitCostMinor || bom.estimatedUnitCostMinor, sym)}/unit
                      </span>
                      <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                        Buildable here: <strong className="text-[#172033] dark:text-slate-200">{bomEval.maxUnitsAvailable}</strong>
                      </p>
                    </div>
                  </div>

                  {bomEval.missingIngredients.length > 0 && (
                    <div className="flex items-start gap-1.5 text-[11px] bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl px-2.5 py-1.5 text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>Shortfall at branch: {bomEval.missingIngredients.join(', ')}</span>
                    </div>
                  )}

                  <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-2.5 space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Components per Batch
                    </p>
                    {bom.components.map((c) => {
                      const prod = productMap.get(c.productId);
                      const baseCode = prod ? normalizeProduct(prod).baseUnit : 'BASE';
                      return (
                        <div
                          key={`${c.productId}_${c.unitCode || ''}`}
                          className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300"
                        >
                          <span>
                            {c.productName}
                            {c.isOptional && (
                              <span className="ml-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                                (optional)
                              </span>
                            )}
                          </span>
                          <span className="font-mono tabular-nums">
                            {c.quantityPerUnit} {c.unitCode || baseCode} ×{' '}
                            {formatMoney(c.unitCostMinor, sym)}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {canManage && (
                    <div className="pt-2 flex flex-wrap items-center justify-end gap-2 border-t border-[#E2E8F0] dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => void handleToggleBomStatus(bom)}
                        className="api-pill-btn px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                      >
                        {bom.status === 'active' ? 'Deactivate' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditBomModal(bom)}
                        className="api-pill-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3 text-[#2563EB] dark:text-blue-400" /> Edit Recipe
                      </button>
                      {bom.status !== 'active' && (
                        <button
                          type="button"
                          onClick={() => {
                            const activeOrder = productionRuns.find(
                              (r) =>
                                r.bomId === bom.bomId &&
                                r.status &&
                                !['completed', 'cancelled'].includes(r.status)
                            );
                            if (activeOrder) {
                              notify(
                                'error',
                                'Active Order Exists',
                                `Complete or cancel production order ${activeOrder.runNumber} before deleting this recipe.`
                              );
                              return;
                            }
                            setDeleteBomTarget(bom);
                          }}
                          className="api-pill-btn p-1.5 border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                          title="Delete BOM Recipe Permanently"
                          aria-label={`Delete BOM recipe for ${bom.outputProductName} permanently`}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                        </button>
                      )}
                      {bom.status === 'active' && (
                        <>
                          <button
                            type="button"
                            onClick={() => openRunModal(bom.bomId, 'order')}
                            className="api-pill-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 cursor-pointer"
                          >
                            <ClipboardCheck className="w-3 h-3" /> Plan Order
                          </button>
                          <button
                            type="button"
                            onClick={() => openRunModal(bom.bomId, 'execute_now')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
                          >
                            <Play className="w-3 h-3" /> Execute Batch
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'runs' && (
        <div className="api-glass-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800 api-glass-header-strip">
            <div>
              <h3 className="text-xs font-bold text-[#172033] dark:text-white">
                Production Orders, Stages &amp; Progress
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Print individual job cards with stage progress or print the full schedule
              </p>
            </div>
            <button
              type="button"
              disabled={productionRuns.length === 0}
              onClick={handlePrintOrdersSchedule}
              className="api-pill-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#172033] dark:text-white disabled:opacity-40 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              Print Orders &amp; Progress
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="api-glass-header-strip border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 uppercase">
                <tr>
                  <th className="px-4 py-3 font-semibold">Order / Run #</th>
                  <th className="px-4 py-3 font-semibold">Finished Product</th>
                  <th className="px-4 py-3 font-semibold">Stage &amp; Progress</th>
                  <th className="px-4 py-3 font-semibold text-right">Planned / Produced</th>
                  <th className="px-4 py-3 font-semibold text-right">Wastage</th>
                  <th className="px-4 py-3 font-semibold text-right">Total Cost</th>
                  <th className="px-4 py-3 font-semibold">Batch / Expiry</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions &amp; Workflow</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {productionRuns.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-600 dark:text-slate-400">
                      No production orders or runs recorded yet.
                    </td>
                  </tr>
                ) : (
                  productionRuns.map((run) => {
                    const effectiveStatus: ProductionRunStatus = run.status || 'completed';
                    const stageMeta = getProductionStageMeta(effectiveStatus);
                    const isBusy = transitioningId === run.runId;
                    return (
                      <tr key={run.runId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="px-4 py-3">
                          <span className="font-mono font-semibold text-[#2563EB] dark:text-blue-400">
                            {run.runNumber}
                          </span>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDateTime(run.createdAt)}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-semibold text-[#172033] dark:text-white">
                            {run.outputProductName}
                          </span>
                          {run.unitCode && (
                            <span className="ml-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              ({run.unitCode})
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 min-w-[165px]">
                          <StatusBadge tone={runStatusTone(effectiveStatus)} className="capitalize">
                            {effectiveStatus.replace(/_/g, ' ')}
                          </StatusBadge>
                          <div className="mt-1.5 space-y-1">
                            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  effectiveStatus === 'cancelled'
                                    ? 'bg-rose-500'
                                    : effectiveStatus === 'completed'
                                      ? 'bg-emerald-500'
                                      : 'bg-[#2563EB]'
                                }`}
                                style={{
                                  width: `${
                                    effectiveStatus === 'cancelled'
                                      ? 100
                                      : stageMeta.progressPercent
                                  }%`,
                                }}
                              />
                            </div>
                            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              {effectiveStatus === 'cancelled'
                                ? 'Cancelled'
                                : `Stage ${stageMeta.stepIndex}/${stageMeta.totalSteps} · ${stageMeta.progressPercent}%`}
                            </p>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {effectiveStatus === 'completed' ? (
                            <span className="font-bold text-emerald-700 dark:text-emerald-400">
                              +{run.quantityProduced}
                              {run.plannedQuantity && run.plannedQuantity !== run.quantityProduced && (
                                <span className="block text-[10px] text-slate-500 dark:text-slate-400 font-normal">
                                  plan: {run.plannedQuantity}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-700 dark:text-slate-300">
                              plan: {run.plannedQuantity ?? run.quantityProduced}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          {run.wastageQuantity ? run.wastageQuantity : '0'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-[#172033] dark:text-white">
                          {formatMoney(run.totalCostMinor, sym)}
                          <span className="block text-[10px] font-normal text-slate-500 dark:text-slate-400">
                            mat {formatMoney(run.materialCostMinor, sym)}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          {run.batchNumber ? `${run.batchNumber}${run.expiryDate ? ` (${run.expiryDate})` : ''}` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1 flex-wrap justify-end">
                            <button
                              type="button"
                              onClick={() => handlePrintProductionOrder(run)}
                              className="api-pill-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#172033] dark:text-slate-100 cursor-pointer"
                              title="Print Production Order, Stages & Progress"
                            >
                              <Printer className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />
                              Print
                            </button>
                            {canManage && effectiveStatus === 'draft' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOrderTransition(run, 'pending_approval')}
                                className="api-pill-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold cursor-pointer"
                              >
                                <Send className="w-3 h-3 text-[#2563EB]" /> Submit
                              </button>
                            )}
                            {canManage && effectiveStatus === 'pending_approval' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOrderTransition(run, 'approved')}
                                className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Approve
                              </button>
                            )}
                            {canManage && (effectiveStatus === 'approved' || effectiveStatus === 'draft') && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOrderTransition(run, 'planned')}
                                className="api-pill-btn px-2 py-1 text-[11px] font-semibold cursor-pointer"
                              >
                                Plan
                              </button>
                            )}
                            {canManage && effectiveStatus === 'planned' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOrderTransition(run, 'in_progress')}
                                className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Start
                              </button>
                            )}
                            {canManage &&
                              (effectiveStatus === 'planned' ||
                                effectiveStatus === 'in_progress' ||
                                effectiveStatus === 'approved') && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => openCompleteOrderModal(run)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3 h-3" /> Complete
                                </button>
                              )}
                            {canManage &&
                              effectiveStatus !== 'completed' &&
                              effectiveStatus !== 'cancelled' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleOrderTransition(run, 'cancelled')}
                                  className="p-1 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer"
                                  title="Cancel order"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* BOM Create / Edit Modal */}
      {bomModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0B1320]/72 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="api-glass-card rounded-2xl w-full max-w-2xl p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                  <Factory className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h2 className="font-bold text-sm text-[#172033] dark:text-white">
                  {editingBom ? `Edit BOM Recipe — ${editingBom.outputProductName}` : 'Create Bill of Materials (BOM)'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setBomModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveBom} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Finished Output Product *
                  </label>
                  <select
                    required
                    disabled={Boolean(editingBom)}
                    value={outputProductId}
                    onChange={(e) => handleOutputProductChange(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="">Select finished product...</option>
                    {products.map((p) => (
                      <option key={p.productId} value={p.productId}>
                        {p.name} ({p.sku}) — {ITEM_CLASSIFICATION_LABELS[normalizeProduct(p).itemType]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Workflow Type *
                  </label>
                  <select
                    value={workflowType}
                    onChange={(e) => setWorkflowType(e.target.value as BomWorkflowType)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="production_bom">Batch Production / Assembly BOM</option>
                    <option value="sale_deduction">POS Sale Auto-Deduction (Recipe)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Output Unit
                  </label>
                  <select
                    value={outputUnitCode}
                    onChange={(e) => setOutputUnitCode(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {(() => {
                      const outProd = productMap.get(outputProductId);
                      const units = outProd ? normalizeProduct(outProd).units : [];
                      if (units.length === 0) return <option value="PCS">PCS</option>;
                      return units.map((u) => (
                        <option key={u.unitCode} value={u.unitCode}>
                          {u.unitCode}
                        </option>
                      ));
                    })()}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Batch Yield Qty *
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={batchYieldQty}
                    onChange={(e) => setBatchYieldQty(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Overhead ({sym})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={overheadCostStr}
                    onChange={(e) => setOverheadCostStr(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Version / Eff. Date
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min="1"
                      value={bomVersion}
                      onChange={(e) => setBomVersion(e.target.value)}
                      className="w-14 px-2 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                      title="Recipe Version"
                    />
                    <input
                      type="date"
                      value={effectiveDate}
                      onChange={(e) => setEffectiveDate(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDefaultBom}
                  onChange={(e) => setIsDefaultBom(e.target.checked)}
                  className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                />
                Set as default active recipe for this product
              </label>

              <div className="space-y-2 border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3 bg-[#F5F7FB]/50 dark:bg-[#0B1320]/40">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    Recipe Components (Raw Materials, Packaging, Sub-Components)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setBomRows((prev) => [
                        {
                          productId: '',
                          unitCode: 'PCS',
                          conversionFactor: 1,
                          quantityPerUnit: '1',
                          isOptional: false,
                        },
                        ...prev,
                      ])
                    }
                    className="text-[#2563EB] dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                  >
                    + Add Material
                  </button>
                </div>
                {bomRows.map((row, idx) => {
                  const compProd = productMap.get(row.productId);
                  const compNorm = compProd ? normalizeProduct(compProd) : null;
                  const unitChoices = compNorm ? compNorm.units.filter((u) => u.isActive) : [];
                  return (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <select
                        required
                        value={row.productId}
                        onChange={(e) => handleComponentProductChange(idx, e.target.value)}
                        className="col-span-5 px-2.5 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      >
                        <option value="">Select component...</option>
                        {products
                          .filter(
                            (p) =>
                              p.productId !== outputProductId &&
                              (normalizeProduct(p).isBomComponent || p.productId === row.productId)
                          )
                          .map((p) => (
                            <option key={p.productId} value={p.productId}>
                              {p.name} ({p.sku})
                            </option>
                          ))}
                      </select>
                      <select
                        value={row.unitCode}
                        onChange={(e) => handleComponentUnitChange(idx, e.target.value)}
                        className="col-span-3 px-2 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      >
                        {unitChoices.length === 0 ? (
                          <option value={row.unitCode || 'PCS'}>{row.unitCode || 'PCS'}</option>
                        ) : (
                          unitChoices.map((u) => (
                            <option key={u.unitCode} value={u.unitCode}>
                              {u.unitCode} (×{u.conversionFactor})
                            </option>
                          ))
                        )}
                      </select>
                      <input
                        type="number"
                        step="0.0001"
                        min="0.0001"
                        required
                        value={row.quantityPerUnit}
                        onChange={(e) =>
                          setBomRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, quantityPerUnit: e.target.value } : r
                            )
                          )
                        }
                        className="col-span-2 px-2 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                        placeholder="Qty"
                      />
                      <label className="col-span-1 flex items-center justify-center gap-1 text-[10px] text-slate-600 dark:text-slate-400 cursor-pointer" title="Optional ingredient">
                        <input
                          type="checkbox"
                          checked={row.isOptional}
                          onChange={(e) =>
                            setBomRows((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, isOptional: e.target.checked } : r
                              )
                            )
                          }
                        />
                        Opt
                      </label>
                      {bomRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setBomRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="col-span-1 text-rose-500 flex justify-center hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Live Cost & Availability Preview */}
              <div className="bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="space-y-0.5">
                  <p className="text-slate-600 dark:text-slate-400">
                    Material Cost/Batch:{' '}
                    <strong className="font-mono text-[#172033] dark:text-white">
                      {formatMoney(draftBomPreview.materialCostPerBatchMinor, sym)}
                    </strong>{' '}
                    · Est. Unit Cost:{' '}
                    <strong className="font-mono text-teal-700 dark:text-teal-400">
                      {formatMoney(draftBomPreview.estimatedUnitCostMinor, sym)}
                    </strong>
                  </p>
                  {draftBomPreview.missingIngredients.length > 0 && (
                    <p className="text-amber-700 dark:text-amber-400">
                      Branch shortfall: {draftBomPreview.missingIngredients.join(', ')}
                    </p>
                  )}
                </div>
                <span className="font-mono font-semibold text-[#2563EB] dark:text-blue-400">
                  Max buildable at branch: {draftBomPreview.maxUnitsAvailable}
                </span>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Notes</label>
                <input
                  value={bomNotes}
                  onChange={(e) => setBomNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBomModalOpen(false)}
                  className="api-pill-btn px-4 py-2 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBom}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {savingBom ? 'Saving...' : editingBom ? 'Update BOM Recipe' : 'Save BOM Recipe'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Production Order / Direct Batch Execution Modal */}
      {runModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0B1320]/72 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="api-glass-card rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                  <Play className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h2 className="font-bold text-sm text-[#172033] dark:text-white">
                  {runMode === 'execute_now' ? 'Execute Production Batch Now' : 'Create Production Order'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setRunModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitOrderOrRun} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRunMode('order')}
                  className={`py-2 px-3 rounded-xl font-semibold border transition-colors cursor-pointer ${
                    runMode === 'order'
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-white dark:bg-[#0B1320] text-slate-700 dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700'
                  }`}
                >
                  Staged Order
                </button>
                <button
                  type="button"
                  onClick={() => setRunMode('execute_now')}
                  className={`py-2 px-3 rounded-xl font-semibold border transition-colors cursor-pointer ${
                    runMode === 'execute_now'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-[#0B1320] text-slate-700 dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700'
                  }`}
                >
                  Execute Immediately
                </button>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">BOM Recipe *</label>
                <select
                  required
                  value={selectedBomId}
                  onChange={(e) => setSelectedBomId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  {manufacturingBoms
                    .filter((b) => b.status === 'active')
                    .map((b) => (
                      <option key={b.bomId} value={b.bomId}>
                        {b.outputProductName} (Yield {b.batchYieldQuantity} {b.outputUnitCode || 'UNIT'}/batch)
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Batches Multiplier *
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={batchesCount}
                    onChange={(e) => setBatchesCount(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                {runMode === 'order' ? (
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Initial Stage
                    </label>
                    <select
                      value={initialOrderStatus}
                      onChange={(e) =>
                        setInitialOrderStatus(
                          e.target.value as Extract<
                            ProductionRunStatus,
                            'draft' | 'pending_approval' | 'planned' | 'in_progress'
                          >
                        )
                      }
                      className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="draft">Draft</option>
                      <option value="pending_approval">Pending Approval</option>
                      <option value="planned">Planned</option>
                      <option value="in_progress">In Progress</option>
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Wastage Qty
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={directWastageQty}
                      onChange={(e) => setDirectWastageQty(e.target.value)}
                      className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Lot / Batch # (optional)
                  </label>
                  <input
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value)}
                    placeholder="LOT-2026-01"
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Expiry Date (optional)
                  </label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>

              {runMode === 'order' && (
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Order Notes
                  </label>
                  <input
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="Shift instructions or prep notes"
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              )}

              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {runMode === 'order'
                  ? 'Raw materials remain untouched until the production order is marked Completed.'
                  : 'Immediately deducts raw materials and registers an active FEFO batch if Batch # & Expiry Date are provided.'}
              </p>
              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setRunModalOpen(false)}
                  className="api-pill-btn px-4 py-2 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                {runMode === 'order' && (
                  <button
                    type="submit"
                    disabled={runningProd}
                    onClick={() => {
                      printOnCreateRef.current = true;
                    }}
                    className="api-pill-btn inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold text-[#172033] dark:text-white disabled:opacity-50 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                    Create &amp; Print
                  </button>
                )}
                <button
                  type="submit"
                  disabled={runningProd}
                  onClick={() => {
                    printOnCreateRef.current = false;
                  }}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {runningProd
                    ? 'Processing...'
                    : runMode === 'execute_now'
                      ? 'Complete Production Run'
                      : 'Create Production Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Complete Production Order Modal */}
      {completeTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1320]/72 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="api-glass-card rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div>
                <h2 className="font-bold text-sm text-[#172033] dark:text-white">
                  Complete Production Order — {completeTarget.runNumber}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {completeTarget.outputProductName} (Planned: {completeTarget.plannedQuantity ?? 0}{' '}
                  {completeTarget.unitCode || 'UNIT'})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompleteTarget(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCompleteProductionOrder} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Actual Good Output *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={actualOutputStr}
                    onChange={(e) => setActualOutputStr(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Wastage / Scrap Qty
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={wastageStr}
                    onChange={(e) => setWastageStr(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Lot / Batch #
                  </label>
                  <input
                    value={completeBatchNum}
                    onChange={(e) => setCompleteBatchNum(e.target.value)}
                    placeholder="LOT-..."
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Expiry Date
                  </label>
                  <input
                    type="date"
                    value={completeExpiry}
                    onChange={(e) => setCompleteExpiry(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Completion Notes
                </label>
                <input
                  value={completeNotes}
                  onChange={(e) => setCompleteNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                Completing deducts recipe components proportionally (output + wastage) and credits finished stock with weighted average cost.
              </p>
              <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCompleteTarget(null)}
                  className="api-pill-btn px-4 py-2 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={transitioningId === completeTarget.runId}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {transitioningId === completeTarget.runId ? 'Completing...' : 'Post Output & Deduct Materials'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteBomTarget)}
        destructive
        loading={deletingBom}
        confirmLabel="Delete Permanently"
        title={
          deleteBomTarget
            ? `Permanently Delete Recipe for "${deleteBomTarget.outputProductName}"?`
            : 'Delete Recipe?'
        }
        description={
          deleteBomTarget
            ? `This will permanently delete the inactive BOM recipe for "${deleteBomTarget.outputProductName}" (${deleteBomTarget.components.length} component(s)). Historical completed or cancelled production runs remain preserved. This action cannot be undone.`
            : ''
        }
        onConfirm={() => void handleConfirmDeleteBom()}
        onCancel={() => {
          if (!deletingBom) setDeleteBomTarget(null);
        }}
      />

      <PrintOptionsModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printDoc}
      />
    </div>
  );
}
