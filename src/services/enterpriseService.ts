import {
  deleteDoc,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  calculateMonthlyDepreciationMinor,
  DEFAULT_GHANA_COA,
  validateJournalEntryLines,
} from '../lib/accountingEngine';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { calculateEmployeePayrollBreakdown, summarizePayrollLines } from '../lib/ghanaPayroll';
import type {
  AccountingAccount,
  BomComponent,
  CrmLead,
  CrmLeadStage,
  CrmQuoteItem,
  CrmQuoteStatus,
  CustomReportDataset,
  DepreciationMethod,
  Employee,
  FixedAsset,
  JournalEntryLine,
  JournalSourceModule,
  LeaveType,
  PayrollRun,
  PayrollRunLine,
  Product,
  StorefrontCatalogItem,
  StorefrontConfig,
  StorefrontOrder,
  StorefrontOrderStatus,
  WebhookEventType,
} from '../types/pos';
import { cleanOptional, makeId, recordAuditLog } from './auditService';

// ============================================================================
// 1. Batch & Expiry Tracking (FEFO)
// ============================================================================

export async function createStockBatch(params: {
  organizationId: string;
  branchId: string;
  productId: string;
  productName: string;
  sku?: string;
  batchNumber: string;
  manufactureDate?: string;
  expiryDate: string;
  quantity: number;
  costPriceMinor: number;
  supplierName?: string;
  notes?: string;
  alsoReceiveStock?: boolean;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const batchId = makeId('bat');
  const qty = Math.max(0, Math.round(params.quantity));

  try {
    await runTransaction(db, async (tx) => {
      const batchRef = doc(db, 'stockBatches', batchId);
      const inventoryId = `${params.branchId}_${params.productId}`;
      const invRef = doc(db, 'branchInventory', inventoryId);
      const prodRef = doc(db, 'products', params.productId);

      let invSnap = null;
      let prodSnap = null;
      if (params.alsoReceiveStock && qty > 0) {
        [invSnap, prodSnap] = await Promise.all([tx.get(invRef), tx.get(prodRef)]);
      }

      tx.set(
        batchRef,
        cleanOptional({
          batchId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          productId: params.productId,
          productName: params.productName.trim().slice(0, 180),
          sku: params.sku?.trim(),
          batchNumber: params.batchNumber.trim().slice(0, 80),
          manufactureDate: params.manufactureDate?.trim() || undefined,
          expiryDate: params.expiryDate.trim(),
          quantityInitial: qty,
          quantityRemaining: qty,
          costPriceMinor: Math.max(0, Math.round(params.costPriceMinor)),
          supplierName: params.supplierName?.trim() || undefined,
          notes: params.notes?.trim() || undefined,
          status: qty > 0 ? 'active' : 'depleted',
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      if (params.alsoReceiveStock && qty > 0) {
        const prod = prodSnap?.exists() ? (prodSnap.data() as Product) : null;
        const prevQty = invSnap?.exists() ? Number(invSnap.data().quantityAvailable || 0) : 0;
        const newQty = prevQty + qty;
        const movId = makeId('mov');

        if (invSnap?.exists()) {
          tx.update(invRef, {
            quantityAvailable: newQty,
            costPriceMinor: Math.max(0, Math.round(params.costPriceMinor)),
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(invRef, {
            inventoryId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            productId: params.productId,
            quantityAvailable: newQty,
            reorderLevel: prod?.minimumStock ?? 5,
            costPriceMinor: Math.max(0, Math.round(params.costPriceMinor)),
            sellingPriceMinor: prod?.sellingPriceMinor ?? Math.round(params.costPriceMinor * 1.25),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(doc(db, 'stockMovements', movId), {
          movementId: movId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          productId: params.productId,
          movementType: 'purchase_receipt',
          quantity: qty,
          previousQuantity: prevQty,
          newQuantity: newQty,
          referenceType: 'stock_batch',
          referenceId: batchId,
          reason: `Batch ${params.batchNumber} received (exp ${params.expiryDate})`,
          performedBy: uid,
          createdAt: serverTimestamp(),
        });
      }
    });

    await recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'batch.create',
      resourceType: 'stockBatch',
      resourceId: batchId,
      details: `Logged batch ${params.batchNumber} for ${params.productName} (qty ${qty}, exp ${params.expiryDate})`,
    });
    return batchId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `stockBatches/${batchId}`);
  }
}

export async function writeOffExpiredBatch(params: {
  organizationId: string;
  batchId: string;
  reason?: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  try {
    await runTransaction(db, async (tx) => {
      const batchRef = doc(db, 'stockBatches', params.batchId);
      const batchSnap = await tx.get(batchRef);
      if (!batchSnap.exists()) throw new Error('Stock batch not found.');
      const batch = batchSnap.data();
      if (batch.status === 'written_off') return;

      const writeOffQty = Math.max(0, Number(batch.quantityRemaining || 0));
      const inventoryId = `${batch.branchId}_${batch.productId}`;
      const invRef = doc(db, 'branchInventory', inventoryId);
      const invSnap = await tx.get(invRef);

      if (writeOffQty > 0 && invSnap.exists()) {
        const prevQty = Number(invSnap.data().quantityAvailable || 0);
        const newQty = Math.max(0, prevQty - writeOffQty);
        const movId = makeId('mov');
        tx.update(invRef, {
          quantityAvailable: newQty,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stockMovements', movId), {
          movementId: movId,
          organizationId: params.organizationId,
          branchId: batch.branchId,
          productId: batch.productId,
          movementType: 'expired',
          quantity: -writeOffQty,
          previousQuantity: prevQty,
          newQuantity: newQty,
          referenceType: 'stock_batch',
          referenceId: params.batchId,
          reason: params.reason?.trim() || `Expired batch ${batch.batchNumber} written off`,
          performedBy: uid,
          createdAt: serverTimestamp(),
        });
      }

      tx.update(batchRef, {
        quantityRemaining: 0,
        status: 'written_off',
        notes: params.reason?.trim() || `Written off (${writeOffQty} units)`,
        updatedAt: serverTimestamp(),
      });
    });

    await recordAuditLog({
      organizationId: params.organizationId,
      action: 'batch.write_off',
      resourceType: 'stockBatch',
      resourceId: params.batchId,
      details: `Wrote off stock batch ${params.batchId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stockBatches/${params.batchId}`);
  }
}

// ============================================================================
// 2. Full Double-Entry Accounting
// ============================================================================

export async function seedDefaultGhanaCoa(organizationId: string): Promise<number> {
  try {
    const batch = writeBatch(db);
    let created = 0;
    for (const tpl of DEFAULT_GHANA_COA) {
      const accountId = `${organizationId}_coa_${tpl.code}`;
      batch.set(
        doc(db, 'accountingAccounts', accountId),
        {
          accountId,
          organizationId,
          code: tpl.code,
          name: tpl.name,
          type: tpl.type,
          subType: tpl.subType,
          description: tpl.description,
          isSystem: true,
          isActive: true,
          openingBalanceMinor: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      created += 1;
    }
    await batch.commit();
    await recordAuditLog({
      organizationId,
      action: 'accounting.seed_coa',
      resourceType: 'accountingAccount',
      resourceId: organizationId,
      details: `Seeded ${created} Ghana Retail Chart of Accounts entries`,
    });
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'accountingAccounts');
  }
}

export async function createAccountingAccount(params: {
  organizationId: string;
  code: string;
  name: string;
  type: AccountingAccount['type'];
  subType?: string;
  description?: string;
  openingBalanceMinor: number;
}): Promise<string> {
  const accountId = makeId('acc');
  try {
    await setDoc(
      doc(db, 'accountingAccounts', accountId),
      cleanOptional({
        accountId,
        organizationId: params.organizationId,
        code: params.code.trim(),
        name: params.name.trim(),
        type: params.type,
        subType: params.subType?.trim() || undefined,
        description: params.description?.trim() || undefined,
        isSystem: false,
        isActive: true,
        openingBalanceMinor: Math.round(params.openingBalanceMinor || 0),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return accountId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `accountingAccounts/${accountId}`);
  }
}

export async function postJournalEntry(params: {
  organizationId: string;
  branchId?: string;
  entryDate: string;
  description: string;
  sourceModule: JournalSourceModule;
  referenceId?: string;
  lines: JournalEntryLine[];
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const check = validateJournalEntryLines(params.lines);
  if (!check.valid) throw new Error(check.error || 'Unbalanced journal entry.');

  const entryId = makeId('jrn');
  const entryNumber = `JRN-${Date.now().toString(36).toUpperCase()}`;

  try {
    await setDoc(
      doc(db, 'journalEntries', entryId),
      cleanOptional({
        entryId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        entryNumber,
        entryDate: params.entryDate,
        description: params.description.trim().slice(0, 300),
        sourceModule: params.sourceModule,
        referenceId: params.referenceId,
        lines: params.lines.map((l) => ({
          accountId: l.accountId,
          accountCode: l.accountCode,
          accountName: l.accountName,
          debitMinor: Math.max(0, Math.round(l.debitMinor || 0)),
          creditMinor: Math.max(0, Math.round(l.creditMinor || 0)),
          ...(l.memo ? { memo: l.memo.slice(0, 140) } : {}),
        })),
        totalDebitMinor: check.totalDebitMinor,
        totalCreditMinor: check.totalCreditMinor,
        status: 'posted',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'accounting.journal_post',
      resourceType: 'journalEntry',
      resourceId: entryId,
      details: `Posted ${entryNumber}: ${params.description} (${check.totalDebitMinor} minor)`,
    });
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `journalEntries/${entryId}`);
  }
}

export async function createBankReconciliation(params: {
  organizationId: string;
  accountId: string;
  accountName: string;
  statementDate: string;
  statementEndingBalanceMinor: number;
  bookBalanceMinor: number;
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const reconciliationId = makeId('rec');
  const differenceMinor =
    Math.round(params.statementEndingBalanceMinor) - Math.round(params.bookBalanceMinor);

  try {
    await setDoc(
      doc(db, 'bankReconciliations', reconciliationId),
      cleanOptional({
        reconciliationId,
        organizationId: params.organizationId,
        accountId: params.accountId,
        accountName: params.accountName,
        statementDate: params.statementDate,
        statementEndingBalanceMinor: Math.round(params.statementEndingBalanceMinor),
        bookBalanceMinor: Math.round(params.bookBalanceMinor),
        differenceMinor,
        notes: params.notes?.trim() || undefined,
        status: differenceMinor === 0 ? 'reconciled' : 'variance',
        reconciledBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return reconciliationId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `bankReconciliations/${reconciliationId}`);
  }
}

// ============================================================================
// 3. HRM & Ghana Statutory Payroll
// ============================================================================

export async function createEmployee(params: {
  organizationId: string;
  branchId: string;
  staffCode: string;
  fullName: string;
  email?: string;
  phone?: string;
  department: string;
  jobTitle: string;
  employmentType: Employee['employmentType'];
  hireDate: string;
  basicSalaryMinor: number;
  allowancesMinor: number;
  ssnitNumber?: string;
  tinNumber?: string;
  bankName?: string;
  bankAccountNumber?: string;
  momoNumber?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const employeeId = makeId('emp');

  try {
    await setDoc(
      doc(db, 'employees', employeeId),
      cleanOptional({
        employeeId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        staffCode: params.staffCode.trim(),
        fullName: params.fullName.trim(),
        email: params.email?.trim() || undefined,
        phone: params.phone?.trim() || undefined,
        department: params.department.trim(),
        jobTitle: params.jobTitle.trim(),
        employmentType: params.employmentType,
        hireDate: params.hireDate,
        basicSalaryMinor: Math.max(0, Math.round(params.basicSalaryMinor)),
        allowancesMinor: Math.max(0, Math.round(params.allowancesMinor || 0)),
        ssnitNumber: params.ssnitNumber?.trim() || undefined,
        tinNumber: params.tinNumber?.trim() || undefined,
        bankName: params.bankName?.trim() || undefined,
        bankAccountNumber: params.bankAccountNumber?.trim() || undefined,
        momoNumber: params.momoNumber?.trim() || undefined,
        status: 'active',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return employeeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `employees/${employeeId}`);
  }
}

export async function updateEmployeeStatus(
  employeeId: string,
  status: Employee['status']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'employees', employeeId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `employees/${employeeId}`);
  }
}

export async function createLeaveRequest(params: {
  organizationId: string;
  branchId: string;
  employeeId: string;
  employeeName: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  daysCount: number;
  reason?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const leaveId = makeId('lev');

  try {
    await setDoc(
      doc(db, 'leaveRequests', leaveId),
      cleanOptional({
        leaveId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        employeeId: params.employeeId,
        employeeName: params.employeeName,
        leaveType: params.leaveType,
        startDate: params.startDate,
        endDate: params.endDate,
        daysCount: Math.max(1, Math.round(params.daysCount)),
        reason: params.reason?.trim() || undefined,
        status: 'pending',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return leaveId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `leaveRequests/${leaveId}`);
  }
}

export async function decideLeaveRequest(
  leaveId: string,
  decision: 'approved' | 'rejected'
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  try {
    await updateDoc(doc(db, 'leaveRequests', leaveId), {
      status: decision,
      approvedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `leaveRequests/${leaveId}`);
  }
}

export async function createPayrollRun(params: {
  organizationId: string;
  branchId?: string;
  periodLabel: string;
  payDate: string;
  employees: Employee[];
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const activeEmployees = params.employees.filter((e) => e.status === 'active');
  if (activeEmployees.length === 0) {
    throw new Error('Add at least one active employee before generating payroll.');
  }

  const lines: PayrollRunLine[] = activeEmployees.map((emp) => {
    const calc = calculateEmployeePayrollBreakdown({
      basicSalaryMinor: emp.basicSalaryMinor,
      allowancesMinor: emp.allowancesMinor,
    });
    return {
      employeeId: emp.employeeId,
      employeeName: emp.fullName,
      staffCode: emp.staffCode,
      department: emp.department,
      ...calc,
    };
  });
  const totals = summarizePayrollLines(lines);
  const payrollRunId = makeId('payrun');

  try {
    await setDoc(
      doc(db, 'payrollRuns', payrollRunId),
      cleanOptional({
        payrollRunId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        periodLabel: params.periodLabel,
        payDate: params.payDate,
        employeeCount: totals.employeeCount,
        totalGrossMinor: totals.totalGrossMinor,
        totalSsnitEmployeeMinor: totals.totalSsnitEmployeeMinor,
        totalSsnitEmployerMinor: totals.totalSsnitEmployerMinor,
        totalPayeMinor: totals.totalPayeMinor,
        totalNetPayMinor: totals.totalNetPayMinor,
        lines,
        status: 'draft',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await recordAuditLog({
      organizationId: params.organizationId,
      action: 'payroll.create',
      resourceType: 'payrollRun',
      resourceId: payrollRunId,
      details: `Generated payroll ${params.periodLabel} for ${totals.employeeCount} employees`,
    });
    return payrollRunId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `payrollRuns/${payrollRunId}`);
  }
}

export async function updatePayrollRunStatus(params: {
  organizationId: string;
  payrollRun: PayrollRun;
  status: 'approved' | 'paid';
  accounts?: AccountingAccount[];
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  try {
    await updateDoc(doc(db, 'payrollRuns', params.payrollRun.payrollRunId), {
      status: params.status,
      approvedBy: uid,
      updatedAt: serverTimestamp(),
    });

    if (params.status === 'paid' && params.accounts && params.accounts.length > 0) {
      const salaryAcc = params.accounts.find((a) => a.code === '6100');
      const statutoryAcc = params.accounts.find((a) => a.code === '2200');
      const bankAcc = params.accounts.find((a) => a.code === '1020') || params.accounts.find((a) => a.code === '1010');
      if (salaryAcc && statutoryAcc && bankAcc) {
        const totalSalaryExpense =
          params.payrollRun.totalGrossMinor + params.payrollRun.totalSsnitEmployerMinor;
        const totalStatutory =
          params.payrollRun.totalSsnitEmployeeMinor +
          params.payrollRun.totalSsnitEmployerMinor +
          params.payrollRun.totalPayeMinor;
        const totalNet = params.payrollRun.totalNetPayMinor;
        if (totalSalaryExpense > 0 && totalSalaryExpense === totalStatutory + totalNet) {
          await postJournalEntry({
            organizationId: params.organizationId,
            entryDate: params.payrollRun.payDate,
            description: `Payroll settlement ${params.payrollRun.periodLabel}`,
            sourceModule: 'payroll',
            referenceId: params.payrollRun.payrollRunId,
            lines: [
              {
                accountId: salaryAcc.accountId,
                accountCode: salaryAcc.code,
                accountName: salaryAcc.name,
                debitMinor: totalSalaryExpense,
                creditMinor: 0,
              },
              {
                accountId: statutoryAcc.accountId,
                accountCode: statutoryAcc.code,
                accountName: statutoryAcc.name,
                debitMinor: 0,
                creditMinor: totalStatutory,
              },
              {
                accountId: bankAcc.accountId,
                accountCode: bankAcc.code,
                accountName: bankAcc.name,
                debitMinor: 0,
                creditMinor: totalNet,
              },
            ],
          });
        }
      }
    }
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `payrollRuns/${params.payrollRun.payrollRunId}`
    );
  }
}

// ============================================================================
// 4. Fixed Asset Management
// ============================================================================

export async function createFixedAsset(params: {
  organizationId: string;
  branchId: string;
  assetCode: string;
  name: string;
  category: string;
  purchaseDate: string;
  costMinor: number;
  salvageValueMinor: number;
  usefulLifeMonths: number;
  depreciationMethod: DepreciationMethod;
  serialNumber?: string;
  assignedTo?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const assetId = makeId('ast');

  try {
    await setDoc(
      doc(db, 'fixedAssets', assetId),
      cleanOptional({
        assetId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        assetCode: params.assetCode.trim(),
        name: params.name.trim(),
        category: params.category.trim(),
        purchaseDate: params.purchaseDate,
        costMinor: Math.max(0, Math.round(params.costMinor)),
        salvageValueMinor: Math.max(0, Math.round(params.salvageValueMinor || 0)),
        usefulLifeMonths: Math.max(1, Math.round(params.usefulLifeMonths)),
        depreciationMethod: params.depreciationMethod,
        accumulatedDepreciationMinor: 0,
        serialNumber: params.serialNumber?.trim() || undefined,
        assignedTo: params.assignedTo?.trim() || undefined,
        status: 'active',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return assetId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `fixedAssets/${assetId}`);
  }
}

export async function runMonthlyAssetDepreciation(params: {
  organizationId: string;
  monthKey: string; // YYYY-MM
  assets: FixedAsset[];
  accounts?: AccountingAccount[];
}): Promise<{ processedCount: number; totalDepreciationMinor: number }> {
  let processedCount = 0;
  let totalDepreciationMinor = 0;

  try {
    const batch = writeBatch(db);
    for (const asset of params.assets) {
      if (asset.status !== 'active') continue;
      if (asset.lastDepreciationMonth === params.monthKey) continue;
      const charge = calculateMonthlyDepreciationMinor(asset);
      if (charge <= 0) continue;

      const nextAccum = asset.accumulatedDepreciationMinor + charge;
      const depreciableCap = Math.max(0, asset.costMinor - asset.salvageValueMinor);
      const nextStatus: FixedAsset['status'] =
        nextAccum >= depreciableCap ? 'fully_depreciated' : 'active';

      batch.update(doc(db, 'fixedAssets', asset.assetId), {
        accumulatedDepreciationMinor: nextAccum,
        lastDepreciationMonth: params.monthKey,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      processedCount += 1;
      totalDepreciationMinor += charge;
    }

    if (processedCount > 0) {
      await batch.commit();
      if (params.accounts && params.accounts.length > 0 && totalDepreciationMinor > 0) {
        const depExp = params.accounts.find((a) => a.code === '6300');
        const accumDep = params.accounts.find((a) => a.code === '1590');
        if (depExp && accumDep) {
          await postJournalEntry({
            organizationId: params.organizationId,
            entryDate: `${params.monthKey}-28`,
            description: `Monthly fixed asset depreciation (${params.monthKey})`,
            sourceModule: 'asset_depreciation',
            referenceId: params.monthKey,
            lines: [
              {
                accountId: depExp.accountId,
                accountCode: depExp.code,
                accountName: depExp.name,
                debitMinor: totalDepreciationMinor,
                creditMinor: 0,
              },
              {
                accountId: accumDep.accountId,
                accountCode: accumDep.code,
                accountName: accumDep.name,
                debitMinor: 0,
                creditMinor: totalDepreciationMinor,
              },
            ],
          });
        }
      }
    }

    return { processedCount, totalDepreciationMinor };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'fixedAssets');
  }
}

export async function disposeFixedAsset(assetId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'fixedAssets', assetId), {
      status: 'disposed',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `fixedAssets/${assetId}`);
  }
}

// ============================================================================
// 5. Online Storefront & E-Commerce
// ============================================================================

export async function saveStorefrontConfig(params: {
  organizationId: string;
  isPublished: boolean;
  storeName: string;
  tagline?: string;
  primaryColor: string;
  whatsappOrderPhone: string;
  deliveryFeeMinor: number;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  defaultBranchId: string;
  publishedCatalog: StorefrontCatalogItem[];
  existing?: StorefrontConfig | null;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const configId = params.organizationId;

  try {
    await setDoc(
      doc(db, 'storefrontConfigs', configId),
      cleanOptional({
        configId,
        organizationId: params.organizationId,
        isPublished: params.isPublished,
        storeName: params.storeName.trim(),
        tagline: params.tagline?.trim() || undefined,
        primaryColor: params.primaryColor,
        whatsappOrderPhone: params.whatsappOrderPhone.trim(),
        deliveryFeeMinor: Math.max(0, Math.round(params.deliveryFeeMinor)),
        pickupEnabled: params.pickupEnabled,
        deliveryEnabled: params.deliveryEnabled,
        defaultBranchId: params.defaultBranchId,
        publishedCatalog: params.publishedCatalog.slice(0, 300),
        updatedBy: uid,
        createdAt: params.existing?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `storefrontConfigs/${configId}`);
  }
}

export async function submitPublicStorefrontOrder(params: {
  organizationId: string;
  branchId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  fulfillmentType: 'pickup' | 'delivery';
  deliveryAddress?: string;
  notes?: string;
  items: Array<{
    productId: string;
    productName: string;
    sku?: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }>;
  subtotalMinor: number;
  deliveryFeeMinor: number;
  totalMinor: number;
}): Promise<{ orderId: string; orderNumber: string }> {
  const orderId = makeId('ord');
  const orderNumber = `ORD-${Date.now().toString(36).toUpperCase()}`;

  try {
    await setDoc(
      doc(db, 'storefrontOrders', orderId),
      cleanOptional({
        orderId,
        orderNumber,
        organizationId: params.organizationId,
        branchId: params.branchId,
        customerName: params.customerName.trim(),
        customerPhone: params.customerPhone.trim(),
        customerEmail: params.customerEmail?.trim() || undefined,
        fulfillmentType: params.fulfillmentType,
        deliveryAddress: params.deliveryAddress?.trim() || undefined,
        notes: params.notes?.trim() || undefined,
        items: params.items,
        subtotalMinor: Math.round(params.subtotalMinor),
        deliveryFeeMinor: Math.round(params.deliveryFeeMinor),
        totalMinor: Math.round(params.totalMinor),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return { orderId, orderNumber };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `storefrontOrders/${orderId}`);
  }
}

export async function updateStorefrontOrderStatus(params: {
  order: StorefrontOrder;
  nextStatus: StorefrontOrderStatus;
  deductStockOnComplete?: boolean;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'storefrontOrders', params.order.orderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error('Order not found.');
      const current = orderSnap.data() as StorefrontOrder;

      if (
        params.deductStockOnComplete &&
        params.nextStatus === 'completed' &&
        current.status !== 'completed'
      ) {
        const invEntries = await Promise.all(
          current.items.map(async (item) => {
            const invId = `${current.branchId}_${item.productId}`;
            const invRef = doc(db, 'branchInventory', invId);
            const snap = await tx.get(invRef);
            return { item, invRef, snap };
          })
        );
        for (const entry of invEntries) {
          if (!entry.snap.exists()) continue;
          const prevQty = Number(entry.snap.data().quantityAvailable || 0);
          const newQty = Math.max(0, prevQty - entry.item.quantity);
          tx.update(entry.invRef, {
            quantityAvailable: newQty,
            updatedAt: serverTimestamp(),
          });
          const movId = makeId('mov');
          tx.set(doc(db, 'stockMovements', movId), {
            movementId: movId,
            organizationId: current.organizationId,
            branchId: current.branchId,
            productId: entry.item.productId,
            movementType: 'sale',
            quantity: -entry.item.quantity,
            previousQuantity: prevQty,
            newQuantity: newQty,
            referenceType: 'storefront_order',
            referenceId: current.orderId,
            reason: `Online storefront order ${current.orderNumber}`,
            performedBy: uid,
            createdAt: serverTimestamp(),
          });
        }
      }

      tx.update(orderRef, {
        status: params.nextStatus,
        handledBy: uid,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `storefrontOrders/${params.order.orderId}`
    );
  }
}

// ============================================================================
// 6. CRM & Sales Pipeline + Quotations
// ============================================================================

export async function createCrmLead(params: {
  organizationId: string;
  branchId: string;
  fullName: string;
  companyName?: string;
  phone?: string;
  email?: string;
  source: CrmLead['source'];
  estimatedValueMinor: number;
  notes?: string;
  assignedToName?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const leadId = makeId('lead');

  try {
    await setDoc(
      doc(db, 'crmLeads', leadId),
      cleanOptional({
        leadId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        fullName: params.fullName.trim(),
        companyName: params.companyName?.trim() || undefined,
        phone: params.phone?.trim() || undefined,
        email: params.email?.trim() || undefined,
        source: params.source,
        stage: 'new',
        estimatedValueMinor: Math.max(0, Math.round(params.estimatedValueMinor || 0)),
        notes: params.notes?.trim() || undefined,
        assignedToName: params.assignedToName?.trim() || undefined,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return leadId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `crmLeads/${leadId}`);
  }
}

export async function updateCrmLeadStage(
  leadId: string,
  stage: CrmLeadStage,
  convertedCustomerId?: string
): Promise<void> {
  try {
    await updateDoc(
      doc(db, 'crmLeads', leadId),
      cleanOptional({
        stage,
        convertedCustomerId,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `crmLeads/${leadId}`);
  }
}

export async function convertLeadToCustomer(lead: CrmLead): Promise<string> {
  if (lead.convertedCustomerId) return lead.convertedCustomerId;
  const customerId = makeId('cus');
  try {
    await runTransaction(db, async (tx) => {
      tx.set(
        doc(db, 'customers', customerId),
        cleanOptional({
          customerId,
          organizationId: lead.organizationId,
          branchId: lead.branchId,
          fullName: lead.fullName,
          phone: lead.phone,
          email: lead.email,
          address: lead.companyName,
          totalPurchasesMinor: 0,
          transactionCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      tx.update(doc(db, 'crmLeads', lead.leadId), {
        stage: 'won',
        convertedCustomerId: customerId,
        updatedAt: serverTimestamp(),
      });
    });
    return customerId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `customers/${customerId}`);
  }
}

export async function createCrmQuote(params: {
  organizationId: string;
  branchId: string;
  leadId?: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  validUntil: string;
  items: CrmQuoteItem[];
  discountMinor: number;
  taxMinor: number;
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const quoteId = makeId('qte');
  const quoteNumber = `QTE-${Date.now().toString(36).toUpperCase()}`;
  const subtotalMinor = params.items.reduce((s, i) => s + i.lineTotalMinor, 0);
  const totalMinor = Math.max(0, subtotalMinor - params.discountMinor + params.taxMinor);

  try {
    await setDoc(
      doc(db, 'crmQuotes', quoteId),
      cleanOptional({
        quoteId,
        quoteNumber,
        organizationId: params.organizationId,
        branchId: params.branchId,
        leadId: params.leadId || undefined,
        customerName: params.customerName.trim(),
        customerPhone: params.customerPhone?.trim() || undefined,
        customerEmail: params.customerEmail?.trim() || undefined,
        validUntil: params.validUntil,
        items: params.items,
        subtotalMinor,
        discountMinor: Math.max(0, Math.round(params.discountMinor)),
        taxMinor: Math.max(0, Math.round(params.taxMinor)),
        totalMinor,
        notes: params.notes?.trim() || undefined,
        status: 'draft',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return quoteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `crmQuotes/${quoteId}`);
  }
}

export async function updateCrmQuoteStatus(
  quoteId: string,
  status: CrmQuoteStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'crmQuotes', quoteId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `crmQuotes/${quoteId}`);
  }
}

// ============================================================================
// 7. Manufacturing & Production (BOM + Transactional Production Runs)
// ============================================================================

export async function createManufacturingBom(params: {
  organizationId: string;
  outputProductId: string;
  outputProductName: string;
  outputSku?: string;
  batchYieldQuantity: number;
  overheadCostMinor: number;
  components: BomComponent[];
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const bomId = makeId('bom');
  const yieldQty = Math.max(1, Math.round(params.batchYieldQuantity));
  const rawCost = params.components.reduce(
    (sum, c) => sum + c.quantityPerUnit * c.unitCostMinor,
    0
  );
  const estimatedUnitCostMinor = Math.round(
    (rawCost + Math.max(0, params.overheadCostMinor)) / yieldQty
  );

  try {
    await setDoc(
      doc(db, 'manufacturingBoms', bomId),
      cleanOptional({
        bomId,
        organizationId: params.organizationId,
        outputProductId: params.outputProductId,
        outputProductName: params.outputProductName,
        outputSku: params.outputSku,
        batchYieldQuantity: yieldQty,
        overheadCostMinor: Math.max(0, Math.round(params.overheadCostMinor)),
        components: params.components,
        estimatedUnitCostMinor,
        notes: params.notes?.trim() || undefined,
        status: 'active',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return bomId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `manufacturingBoms/${bomId}`);
  }
}

export async function executeProductionRun(params: {
  organizationId: string;
  branchId: string;
  bomId: string;
  batchesCount: number;
  batchNumber?: string;
  expiryDate?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  const runId = makeId('run');
  const runNumber = `PRD-${Date.now().toString(36).toUpperCase()}`;
  const multiplier = Math.max(1, Math.round(params.batchesCount));

  try {
    await runTransaction(db, async (tx) => {
      const bomRef = doc(db, 'manufacturingBoms', params.bomId);
      const bomSnap = await tx.get(bomRef);
      if (!bomSnap.exists()) throw new Error('Bill of Materials recipe not found.');
      const bom = bomSnap.data();

      const orgSnap = await tx.get(doc(db, 'organizations', params.organizationId));
      const allowNegative = orgSnap.exists()
        ? Boolean(orgSnap.data().allowNegativeInventory)
        : false;

      const outputInvId = `${params.branchId}_${bom.outputProductId}`;
      const outputInvRef = doc(db, 'branchInventory', outputInvId);
      const outputProdRef = doc(db, 'products', bom.outputProductId);

      const componentSnaps = await Promise.all(
        (bom.components as BomComponent[]).map(async (comp) => {
          const invId = `${params.branchId}_${comp.productId}`;
          const ref = doc(db, 'branchInventory', invId);
          const snap = await tx.get(ref);
          return { comp, ref, snap };
        })
      );
      const [outputInvSnap, outputProdSnap] = await Promise.all([
        tx.get(outputInvRef),
        tx.get(outputProdRef),
      ]);

      let materialCostMinor = 0;
      for (const entry of componentSnaps) {
        const needed = Math.round(entry.comp.quantityPerUnit * multiplier);
        const prevQty = entry.snap.exists()
          ? Number(entry.snap.data().quantityAvailable || 0)
          : 0;
        const newQty = prevQty - needed;
        if (!allowNegative && newQty < 0) {
          throw new Error(
            `Insufficient raw material "${entry.comp.productName}". Need ${needed}, available ${prevQty}.`
          );
        }
        materialCostMinor += needed * entry.comp.unitCostMinor;

        if (entry.snap.exists()) {
          tx.update(entry.ref, {
            quantityAvailable: newQty,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(entry.ref, {
            inventoryId: `${params.branchId}_${entry.comp.productId}`,
            organizationId: params.organizationId,
            branchId: params.branchId,
            productId: entry.comp.productId,
            quantityAvailable: newQty,
            reorderLevel: 5,
            costPriceMinor: entry.comp.unitCostMinor,
            sellingPriceMinor: entry.comp.unitCostMinor,
            updatedAt: serverTimestamp(),
          });
        }

        const movId = makeId('mov');
        tx.set(doc(db, 'stockMovements', movId), {
          movementId: movId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          productId: entry.comp.productId,
          movementType: 'adjustment_reduce',
          quantity: -needed,
          previousQuantity: prevQty,
          newQuantity: newQty,
          referenceType: 'production_run',
          referenceId: runId,
          reason: `Consumed in production run ${runNumber}`,
          performedBy: uid,
          createdAt: serverTimestamp(),
        });
      }

      const quantityProduced = Math.max(1, Math.round(bom.batchYieldQuantity * multiplier));
      const overheadCostMinor = Math.round((bom.overheadCostMinor || 0) * multiplier);
      const totalCostMinor = materialCostMinor + overheadCostMinor;
      const unitCostProduced = Math.round(totalCostMinor / quantityProduced);

      const outPrevQty = outputInvSnap.exists()
        ? Number(outputInvSnap.data().quantityAvailable || 0)
        : 0;
      const outNewQty = outPrevQty + quantityProduced;
      const outProd = outputProdSnap.exists() ? (outputProdSnap.data() as Product) : null;

      if (outputInvSnap.exists()) {
        tx.update(outputInvRef, {
          quantityAvailable: outNewQty,
          costPriceMinor: unitCostProduced,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(outputInvRef, {
          inventoryId: outputInvId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          productId: bom.outputProductId,
          quantityAvailable: outNewQty,
          reorderLevel: outProd?.minimumStock ?? 5,
          costPriceMinor: unitCostProduced,
          sellingPriceMinor: outProd?.sellingPriceMinor ?? Math.round(unitCostProduced * 1.3),
          updatedAt: serverTimestamp(),
        });
      }

      const outMovId = makeId('mov');
      tx.set(doc(db, 'stockMovements', outMovId), {
        movementId: outMovId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        productId: bom.outputProductId,
        movementType: 'adjustment_add',
        quantity: quantityProduced,
        previousQuantity: outPrevQty,
        newQuantity: outNewQty,
        referenceType: 'production_run',
        referenceId: runId,
        reason: `Produced in run ${runNumber}`,
        performedBy: uid,
        createdAt: serverTimestamp(),
      });

      if (params.batchNumber?.trim() && params.expiryDate?.trim()) {
        const batId = makeId('bat');
        tx.set(
          doc(db, 'stockBatches', batId),
          cleanOptional({
            batchId: batId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            productId: bom.outputProductId,
            productName: bom.outputProductName,
            sku: bom.outputSku,
            batchNumber: params.batchNumber.trim(),
            expiryDate: params.expiryDate.trim(),
            quantityInitial: quantityProduced,
            quantityRemaining: quantityProduced,
            costPriceMinor: unitCostProduced,
            notes: `Produced in run ${runNumber}`,
            status: 'active',
            createdBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      tx.set(
        doc(db, 'productionRuns', runId),
        cleanOptional({
          runId,
          runNumber,
          organizationId: params.organizationId,
          branchId: params.branchId,
          bomId: params.bomId,
          outputProductId: bom.outputProductId,
          outputProductName: bom.outputProductName,
          quantityProduced,
          materialCostMinor,
          overheadCostMinor,
          totalCostMinor,
          batchNumber: params.batchNumber?.trim() || undefined,
          expiryDate: params.expiryDate?.trim() || undefined,
          status: 'completed',
          performedBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    await recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'manufacturing.run',
      resourceType: 'productionRun',
      resourceId: runId,
      details: `Completed production run ${runNumber}`,
    });
    return runId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `productionRuns/${runId}`);
  }
}

// ============================================================================
// 8. Custom Report Builder & Outbound Webhooks
// ============================================================================

export async function saveCustomReportTemplate(params: {
  organizationId: string;
  name: string;
  dataset: CustomReportDataset;
  selectedColumns: string[];
  groupBy?: string;
  sortBy?: string;
  sortDirection: 'asc' | 'desc';
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const reportId = makeId('rpt');

  try {
    await setDoc(
      doc(db, 'customReports', reportId),
      cleanOptional({
        reportId,
        organizationId: params.organizationId,
        name: params.name.trim(),
        dataset: params.dataset,
        selectedColumns: params.selectedColumns,
        groupBy: params.groupBy || undefined,
        sortBy: params.sortBy || undefined,
        sortDirection: params.sortDirection,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    return reportId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `customReports/${reportId}`);
  }
}

export async function deleteCustomReportTemplate(reportId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'customReports', reportId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `customReports/${reportId}`);
  }
}

export async function createWebhookEndpoint(params: {
  organizationId: string;
  name: string;
  targetUrl: string;
  events: WebhookEventType[];
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const endpointId = makeId('whk');
  const secretPreview = `whsec_${Math.random().toString(36).slice(2, 10)}`;

  try {
    await setDoc(doc(db, 'webhookEndpoints', endpointId), {
      endpointId,
      organizationId: params.organizationId,
      name: params.name.trim(),
      targetUrl: params.targetUrl.trim(),
      events: params.events,
      secretPreview,
      isActive: true,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return endpointId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `webhookEndpoints/${endpointId}`);
  }
}

export async function toggleWebhookEndpoint(
  endpointId: string,
  isActive: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'webhookEndpoints', endpointId), {
      isActive,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `webhookEndpoints/${endpointId}`);
  }
}

export async function deleteWebhookEndpoint(endpointId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'webhookEndpoints', endpointId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `webhookEndpoints/${endpointId}`);
  }
}

export async function recordWebhookDelivery(params: {
  organizationId: string;
  endpointId: string;
  endpointName: string;
  event: string;
  status: 'success' | 'failed';
  httpStatus?: number;
  responsePreview?: string;
  payloadSummary: string;
}): Promise<string> {
  const deliveryId = makeId('dlv');
  try {
    await setDoc(
      doc(db, 'webhookDeliveries', deliveryId),
      cleanOptional({
        deliveryId,
        organizationId: params.organizationId,
        endpointId: params.endpointId,
        endpointName: params.endpointName,
        event: params.event,
        status: params.status,
        httpStatus: params.httpStatus,
        responsePreview: params.responsePreview?.slice(0, 300),
        payloadSummary: params.payloadSummary.slice(0, 300),
        createdAt: serverTimestamp(),
      })
    );
    await updateDoc(doc(db, 'webhookEndpoints', params.endpointId), {
      lastStatusCode: params.httpStatus ?? 0,
      lastDeliveredAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
    return deliveryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `webhookDeliveries/${deliveryId}`);
  }
}
