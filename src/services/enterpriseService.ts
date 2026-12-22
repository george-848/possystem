import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  calculateMonthlyDepreciationMinor,
  DEFAULT_GHANA_COA,
  validateJournalEntryLines,
} from '../lib/accountingEngine';
import { buildPendingJournalSpecs } from '../lib/accountingSync';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { calculateEmployeePayrollBreakdown, summarizePayrollLines } from '../lib/ghanaPayroll';
import {
  computeBomComponentBaseQty,
  computeWeightedAverageCostMinor,
  normalizeUomCode,
  roundCurrencyMinor,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import type {
  AccountingAccount,
  BomComponent,
  BomWorkflowType,
  CrmLead,
  CrmLeadStage,
  CrmQuoteItem,
  CrmQuoteStatus,
  CustomReportDataset,
  DepreciationMethod,
  Employee,
  Expense,
  FixedAsset,
  JournalEntry,
  JournalEntryLine,
  JournalSourceModule,
  LeaveType,
  ManufacturingBom,
  Organization,
  PayrollRun,
  PayrollRunLine,
  Product,
  ProductionRun,
  ProductionRunStatus,
  Purchase,
  Sale,
  StocktakeItem,
  StocktakeStatus,
  StorefrontCatalogItem,
  StorefrontConfig,
  StorefrontOrder,
  StorefrontOrderStatus,
  WebhookEventType,
} from '../types/pos';
import { cleanOptional, makeId, recordAuditLog } from './auditService';
import { applyStockLedgerMutationsInTx, type LedgerMutationInput } from './inventoryEngine';
import { getDefaultLocationId, getLocationInventoryDocId } from '../lib/multiLocationInventory';

// ============================================================================
// 1. Batch & Expiry Tracking (FEFO)
// ============================================================================

export async function createStockBatch(params: {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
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
  const effectiveLocId = params.locationId?.trim() || getDefaultLocationId(params.branchId);
  const locInvId = getLocationInventoryDocId(effectiveLocId, params.productId);

  try {
    await runTransaction(db, async (tx) => {
      const batchRef = doc(db, 'stockBatches', batchId);
      const inventoryId = `${params.branchId}_${params.productId}`;
      const invRef = doc(db, 'branchInventory', inventoryId);
      const locRef = doc(db, 'inventoryLocations', effectiveLocId);
      const locInvRef = doc(db, 'locationInventory', locInvId);
      const prodRef = doc(db, 'products', params.productId);

      let invSnap = null;
      let prodSnap = null;
      let locSnap = null;
      let locInvSnap = null;
      if (params.alsoReceiveStock && qty > 0) {
        [invSnap, locSnap, locInvSnap, prodSnap] = await Promise.all([
          tx.get(invRef),
          tx.get(locRef),
          tx.get(locInvRef),
          tx.get(prodRef),
        ]);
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
        const locExists = Boolean(locSnap?.exists());
        const resolvedLocName =
          params.locationName?.trim() ||
          (locSnap?.exists() ? String(locSnap.data()?.name || effectiveLocId) : undefined);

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

        if (locExists) {
          const prevLocQty = locInvSnap?.exists() ? Number(locInvSnap.data().quantityOnHand || 0) : 0;
          const locReserved = locInvSnap?.exists() ? Number(locInvSnap.data().reservedQuantity || 0) : 0;
          const newLocQty = roundStockQty(prevLocQty + qty);
          const locAvailable = roundStockQty(newLocQty - locReserved);
          if (locInvSnap?.exists()) {
            tx.update(locInvRef, {
              quantityOnHand: newLocQty,
              availableQuantity: locAvailable,
              costPriceMinor: Math.max(0, Math.round(params.costPriceMinor)),
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(
              locInvRef,
              cleanOptional({
                locationInventoryId: locInvId,
                organizationId: params.organizationId,
                branchId: params.branchId,
                locationId: effectiveLocId,
                productId: params.productId,
                sku: prod?.sku || params.sku?.trim(),
                quantityOnHand: newLocQty,
                reservedQuantity: 0,
                availableQuantity: locAvailable,
                damagedQuantity: 0,
                inTransitQuantity: 0,
                expiredQuantity: 0,
                reorderLevel: prod?.minimumStock ?? 5,
                costPriceMinor: Math.max(0, Math.round(params.costPriceMinor)),
                sellingPriceMinor:
                  prod?.sellingPriceMinor ?? Math.round(params.costPriceMinor * 1.25),
                updatedAt: serverTimestamp(),
              })
            );
          }
        }

        tx.set(
          doc(db, 'stockMovements', movId),
          cleanOptional({
            movementId: movId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            locationId: locExists ? effectiveLocId : undefined,
            locationName: locExists ? resolvedLocName : undefined,
            destinationLocationId: locExists ? effectiveLocId : undefined,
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
          })
        );
      }
    });

    void recordAuditLog({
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
  locationId?: string;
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
      const effectiveLocId = params.locationId?.trim() || getDefaultLocationId(batch.branchId);
      const locInvId = getLocationInventoryDocId(effectiveLocId, batch.productId);
      const invRef = doc(db, 'branchInventory', inventoryId);
      const locRef = doc(db, 'inventoryLocations', effectiveLocId);
      const locInvRef = doc(db, 'locationInventory', locInvId);
      const [invSnap, locSnap, locInvSnap] = await Promise.all([
        tx.get(invRef),
        tx.get(locRef),
        tx.get(locInvRef),
      ]);

      const locExists = locSnap.exists();
      const locName = locExists ? String(locSnap.data()?.name || effectiveLocId) : undefined;

      if (writeOffQty > 0 && invSnap.exists()) {
        const prevQty = Number(invSnap.data().quantityAvailable || 0);
        const newQty = Math.max(0, prevQty - writeOffQty);
        const movId = makeId('mov');
        tx.update(invRef, {
          quantityAvailable: newQty,
          updatedAt: serverTimestamp(),
        });

        if (locExists && locInvSnap.exists()) {
          const prevLocQty = Number(locInvSnap.data().quantityOnHand || 0);
          const locReserved = Number(locInvSnap.data().reservedQuantity || 0);
          const newLocQty = Math.max(0, roundStockQty(prevLocQty - writeOffQty));
          const prevExpired = Number(locInvSnap.data().expiredQuantity || 0);
          tx.update(locInvRef, {
            quantityOnHand: newLocQty,
            availableQuantity: roundStockQty(newLocQty - locReserved),
            expiredQuantity: roundStockQty(prevExpired + writeOffQty),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(
          doc(db, 'stockMovements', movId),
          cleanOptional({
            movementId: movId,
            organizationId: params.organizationId,
            branchId: batch.branchId,
            locationId: locExists ? effectiveLocId : undefined,
            locationName: locExists ? locName : undefined,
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
          })
        );
      }

      tx.update(batchRef, {
        quantityRemaining: 0,
        status: 'written_off',
        notes: params.reason?.trim() || `Written off (${writeOffQty} units)`,
        updatedAt: serverTimestamp(),
      });
    });

    void recordAuditLog({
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
    void recordAuditLog({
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
    void recordAuditLog({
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
    void recordAuditLog({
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
}): Promise<{ deductedCount: number; deductedTotalUnits: number; skippedItems: string[] }> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  try {
    const shouldMaybeDeduct =
      Boolean(params.deductStockOnComplete) &&
      params.nextStatus === 'completed' &&
      params.order.status !== 'completed';

    const locationById = new Map<
      string,
      { name: string; isDefault: boolean; isSellableLocation: boolean; status: string }
    >();
    const preMatchedLocInvByProduct = new Map<string, string[]>();

    if (shouldMaybeDeduct) {
      const orderProductIds = new Set(
        params.order.items.map((it) => it.productId).filter(Boolean)
      );

      if (orderProductIds.size > 0) {
        const [locsSnap, locInvSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'inventoryLocations'),
              where('organizationId', '==', params.order.organizationId),
              where('branchId', '==', params.order.branchId)
            )
          ),
          getDocs(
            query(
              collection(db, 'locationInventory'),
              where('organizationId', '==', params.order.organizationId),
              where('branchId', '==', params.order.branchId)
            )
          ),
        ]);

        for (const locDoc of locsSnap.docs) {
          const d = locDoc.data();
          locationById.set(locDoc.id, {
            name: String(d.name || locDoc.id),
            isDefault: Boolean(d.isDefault),
            isSellableLocation: d.isSellableLocation !== false,
            status: String(d.status || 'active'),
          });
        }

        for (const liDoc of locInvSnap.docs) {
          const d = liDoc.data();
          const pid = String(d.productId || '');
          if (!orderProductIds.has(pid)) continue;
          if (d.status === 'archived') continue;
          const list = preMatchedLocInvByProduct.get(pid) || [];
          list.push(liDoc.id);
          preMatchedLocInvByProduct.set(pid, list);
        }
      }
    }

    const summary = {
      deductedCount: 0,
      deductedTotalUnits: 0,
      skippedItems: [] as string[],
    };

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
        // Aggregate quantities by productId so duplicate lines never overwrite each other
        const aggregatedItems = new Map<
          string,
          { productId: string; name: string; quantity: number }
        >();
        for (const item of current.items) {
          const qty = roundStockQty(Number(item.quantity || 0));
          if (!item.productId || qty <= 0) continue;
          const existing = aggregatedItems.get(item.productId);
          if (existing) {
            existing.quantity = roundStockQty(existing.quantity + qty);
          } else {
            aggregatedItems.set(item.productId, {
              productId: item.productId,
              name: item.productName || item.productId,
              quantity: qty,
            });
          }
        }

        const itemEntries = Array.from(aggregatedItems.values());

        // Perform all transactional reads before any writes
        const readResults = await Promise.all(
          itemEntries.map(async (entry) => {
            const invRef = doc(db, 'branchInventory', `${current.branchId}_${entry.productId}`);
            const locDocIds =
              current.branchId === params.order.branchId
                ? preMatchedLocInvByProduct.get(entry.productId) || []
                : [];
            const [invSnap, ...locSnaps] = await Promise.all([
              tx.get(invRef),
              ...locDocIds.map((id) => tx.get(doc(db, 'locationInventory', id))),
            ]);
            const locEntries = locSnaps
              .map((snap, idx) => ({
                id: locDocIds[idx],
                ref: doc(db, 'locationInventory', locDocIds[idx]),
                snap,
              }))
              .filter(
                (l) => l.snap.exists() && l.snap.data()?.status !== 'archived'
              );
            return { entry, invRef, invSnap, locEntries };
          })
        );

        const getLocationRank = (locationId: string) => {
          const loc = locationById.get(locationId);
          const isActive = !loc || loc.status === 'active';
          const isDefault = Boolean(loc?.isDefault);
          const isSellable = loc ? loc.isSellableLocation : true;
          if (!isActive) return 4;
          if (isDefault && isSellable) return 0;
          if (isSellable) return 1;
          if (isDefault) return 2;
          return 3;
        };

        for (const { entry, invRef, invSnap, locEntries } of readResults) {
          if (locEntries.length > 0) {
            const rows = locEntries.map((l) => {
              const data = l.snap.data()!;
              const locationId = String(data.locationId || '');
              const prevOnHand = roundStockQty(Number(data.quantityOnHand || 0));
              const reservedQty = roundStockQty(Number(data.reservedQuantity || 0));
              return {
                ref: l.ref,
                locationId,
                locationName: locationById.get(locationId)?.name || locationId,
                prevOnHand,
                newOnHand: prevOnHand,
                reservedQty,
                rank: getLocationRank(locationId),
              };
            });

            rows.sort((a, b) => a.rank - b.rank || b.prevOnHand - a.prevOnHand);

            let remaining = entry.quantity;
            let productDeducted = 0;

            for (const row of rows) {
              if (remaining <= 0) break;
              const take = roundStockQty(Math.min(Math.max(0, row.prevOnHand), remaining));
              if (take <= 0) continue;

              row.newOnHand = roundStockQty(Math.max(0, row.prevOnHand - take));
              const newAvailable = roundStockQty(Math.max(0, row.newOnHand - row.reservedQty));
              remaining = roundStockQty(remaining - take);
              productDeducted = roundStockQty(productDeducted + take);

              tx.update(row.ref, {
                quantityOnHand: row.newOnHand,
                availableQuantity: newAvailable,
                updatedAt: serverTimestamp(),
              });

              const movId = makeId('mov');
              tx.set(doc(db, 'stockMovements', movId), {
                movementId: movId,
                organizationId: current.organizationId,
                branchId: current.branchId,
                locationId: row.locationId,
                locationName: row.locationName,
                productId: entry.productId,
                movementType: 'sale',
                quantity: -take,
                previousQuantity: row.prevOnHand,
                newQuantity: row.newOnHand,
                referenceType: 'storefront_order',
                referenceId: current.orderId,
                referenceNumber: current.orderNumber,
                reason: `Online storefront order ${current.orderNumber}`,
                performedBy: uid,
                createdAt: serverTimestamp(),
              });
            }

            if (productDeducted > 0) {
              const branchTotal = roundStockQty(
                rows.reduce((sum, r) => sum + r.newOnHand, 0)
              );
              if (invSnap.exists()) {
                tx.update(invRef, {
                  quantityAvailable: Math.max(0, branchTotal),
                  updatedAt: serverTimestamp(),
                });
              }
              summary.deductedCount += 1;
              summary.deductedTotalUnits = roundStockQty(
                summary.deductedTotalUnits + productDeducted
              );
            } else {
              summary.skippedItems.push(entry.name);
            }
          } else if (invSnap.exists()) {
            const prevQty = roundStockQty(Number(invSnap.data()!.quantityAvailable || 0));
            const take = roundStockQty(Math.min(Math.max(0, prevQty), entry.quantity));
            if (take > 0) {
              const newQty = roundStockQty(Math.max(0, prevQty - take));
              tx.update(invRef, {
                quantityAvailable: newQty,
                updatedAt: serverTimestamp(),
              });
              const movId = makeId('mov');
              tx.set(doc(db, 'stockMovements', movId), {
                movementId: movId,
                organizationId: current.organizationId,
                branchId: current.branchId,
                productId: entry.productId,
                movementType: 'sale',
                quantity: -take,
                previousQuantity: prevQty,
                newQuantity: newQty,
                referenceType: 'storefront_order',
                referenceId: current.orderId,
                referenceNumber: current.orderNumber,
                reason: `Online storefront order ${current.orderNumber}`,
                performedBy: uid,
                createdAt: serverTimestamp(),
              });
              summary.deductedCount += 1;
              summary.deductedTotalUnits = roundStockQty(
                summary.deductedTotalUnits + take
              );
            } else {
              summary.skippedItems.push(entry.name);
            }
          } else {
            summary.skippedItems.push(entry.name);
          }
        }
      }

      tx.update(orderRef, {
        status: params.nextStatus,
        handledBy: uid,
        updatedAt: serverTimestamp(),
      });
    });

    return summary;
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
  outputUnitCode?: string;
  workflowType?: BomWorkflowType;
  version?: number;
  effectiveDate?: string;
  isDefault?: boolean;
  batchYieldQuantity: number;
  overheadCostMinor: number;
  components: BomComponent[];
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const bomId = makeId('bom');
  const yieldQty = Math.max(0.0001, roundStockQty(params.batchYieldQuantity || 1));
  const sanitizedComponents: BomComponent[] = params.components.map((c) =>
    cleanOptional({
      productId: c.productId,
      productName: c.productName.trim().slice(0, 160),
      sku: c.sku?.trim() || undefined,
      unitCode: c.unitCode ? normalizeUomCode(c.unitCode) : undefined,
      conversionFactor:
        c.conversionFactor && c.conversionFactor > 0
          ? roundStockQty(c.conversionFactor)
          : 1,
      quantityPerUnit: Math.max(0.0001, roundStockQty(c.quantityPerUnit)),
      unitCostMinor: Math.max(0, roundCurrencyMinor(c.unitCostMinor)),
      isOptional: Boolean(c.isOptional),
    }) as BomComponent
  );
  const rawCost = sanitizedComponents.reduce(
    (sum, c) =>
      sum + Math.round(computeBomComponentBaseQty(c, 1) * c.unitCostMinor),
    0
  );
  const estimatedUnitCostMinor = Math.round(
    (rawCost + Math.max(0, roundCurrencyMinor(params.overheadCostMinor))) / yieldQty
  );

  try {
    await setDoc(
      doc(db, 'manufacturingBoms', bomId),
      cleanOptional({
        bomId,
        organizationId: params.organizationId,
        outputProductId: params.outputProductId,
        outputProductName: params.outputProductName.trim().slice(0, 160),
        outputSku: params.outputSku?.trim() || undefined,
        outputUnitCode: params.outputUnitCode
          ? normalizeUomCode(params.outputUnitCode)
          : undefined,
        workflowType: params.workflowType || 'production_bom',
        version: Math.max(1, Math.round(params.version || 1)),
        effectiveDate: params.effectiveDate?.trim() || undefined,
        isDefault: params.isDefault ?? true,
        batchYieldQuantity: yieldQty,
        overheadCostMinor: Math.max(0, roundCurrencyMinor(params.overheadCostMinor)),
        components: sanitizedComponents,
        estimatedUnitCostMinor,
        notes: params.notes?.trim().slice(0, 500) || undefined,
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

export async function updateManufacturingBom(
  bomId: string,
  updates: {
    outputUnitCode?: string;
    workflowType?: BomWorkflowType;
    version?: number;
    effectiveDate?: string;
    isDefault?: boolean;
    batchYieldQuantity: number;
    overheadCostMinor: number;
    components: BomComponent[];
    notes?: string;
    status?: 'active' | 'inactive';
  }
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const yieldQty = Math.max(0.0001, roundStockQty(updates.batchYieldQuantity || 1));
  const sanitizedComponents: BomComponent[] = updates.components.map((c) =>
    cleanOptional({
      productId: c.productId,
      productName: c.productName.trim().slice(0, 160),
      sku: c.sku?.trim() || undefined,
      unitCode: c.unitCode ? normalizeUomCode(c.unitCode) : undefined,
      conversionFactor:
        c.conversionFactor && c.conversionFactor > 0
          ? roundStockQty(c.conversionFactor)
          : 1,
      quantityPerUnit: Math.max(0.0001, roundStockQty(c.quantityPerUnit)),
      unitCostMinor: Math.max(0, roundCurrencyMinor(c.unitCostMinor)),
      isOptional: Boolean(c.isOptional),
    }) as BomComponent
  );
  const rawCost = sanitizedComponents.reduce(
    (sum, c) =>
      sum + Math.round(computeBomComponentBaseQty(c, 1) * c.unitCostMinor),
    0
  );
  const estimatedUnitCostMinor = Math.round(
    (rawCost + Math.max(0, roundCurrencyMinor(updates.overheadCostMinor))) / yieldQty
  );

  try {
    await updateDoc(
      doc(db, 'manufacturingBoms', bomId),
      cleanOptional({
        outputUnitCode: updates.outputUnitCode
          ? normalizeUomCode(updates.outputUnitCode)
          : deleteField(),
        workflowType: updates.workflowType || 'production_bom',
        version: updates.version ? Math.max(1, Math.round(updates.version)) : undefined,
        effectiveDate: updates.effectiveDate?.trim() || deleteField(),
        isDefault: updates.isDefault,
        batchYieldQuantity: yieldQty,
        overheadCostMinor: Math.max(0, roundCurrencyMinor(updates.overheadCostMinor)),
        components: sanitizedComponents,
        estimatedUnitCostMinor,
        notes: updates.notes?.trim().slice(0, 500) || deleteField(),
        status: updates.status || 'active',
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `manufacturingBoms/${bomId}`);
  }
}

export async function deleteInactiveManufacturingBom(params: {
  bomId: string;
  organizationId: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const path = `manufacturingBoms/${params.bomId}`;

  const bomRef = doc(db, 'manufacturingBoms', params.bomId);
  const bomSnap = await getDoc(bomRef);
  if (!bomSnap.exists()) {
    throw new Error('Bill of Materials recipe not found.');
  }
  const bom = bomSnap.data() as ManufacturingBom;
  if (bom.organizationId !== params.organizationId) {
    throw new Error('BOM recipe does not belong to the active organization.');
  }
  if (bom.status !== 'inactive') {
    throw new Error('Deactivate this BOM recipe before permanently deleting it.');
  }

  const runsSnap = await getDocs(
    query(
      collection(db, 'productionRuns'),
      where('organizationId', '==', params.organizationId),
      where('bomId', '==', params.bomId)
    )
  );
  const activeRun = runsSnap.docs.find((d) => {
    const run = d.data() as ProductionRun;
    return run.status && !['completed', 'cancelled'].includes(run.status);
  });
  if (activeRun) {
    const runData = activeRun.data() as ProductionRun;
    throw new Error(
      `Cannot delete BOM recipe while production order ${runData.runNumber} is still ${runData.status}. Complete or cancel it first.`
    );
  }

  try {
    await deleteDoc(bomRef);
    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'bom.delete',
      resourceType: 'manufacturingBom',
      resourceId: params.bomId,
      details: `Permanently deleted inactive BOM recipe for "${bom.outputProductName}"`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createProductionOrder(params: {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  bomId: string;
  batchesCount: number;
  initialStatus?: Extract<ProductionRunStatus, 'draft' | 'pending_approval' | 'approved' | 'planned' | 'in_progress'>;
  batchNumber?: string;
  expiryDate?: string;
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  const runId = makeId('run');
  const runNumber = `PRD-${Date.now().toString(36).toUpperCase()}`;
  const multiplier = Math.max(0.0001, roundStockQty(params.batchesCount || 1));

  try {
    await runTransaction(db, async (tx) => {
      const bomSnap = await tx.get(doc(db, 'manufacturingBoms', params.bomId));
      if (!bomSnap.exists()) throw new Error('Bill of Materials recipe not found.');
      const bom = bomSnap.data();

      const materialCostMinor = (bom.components as BomComponent[]).reduce(
        (sum, c) =>
          sum + Math.round(computeBomComponentBaseQty(c, multiplier) * (c.unitCostMinor || 0)),
        0
      );
      const overheadCostMinor = Math.round((bom.overheadCostMinor || 0) * multiplier);
      const plannedQuantity = roundStockQty((bom.batchYieldQuantity || 1) * multiplier);

      tx.set(
        doc(db, 'productionRuns', runId),
        cleanOptional({
          runId,
          runNumber,
          organizationId: params.organizationId,
          branchId: params.branchId,
          locationId: params.locationId?.trim() || undefined,
          locationName: params.locationName?.trim() || undefined,
          bomId: params.bomId,
          outputProductId: bom.outputProductId,
          outputProductName: bom.outputProductName,
          plannedQuantity,
          quantityProduced: 0,
          wastageQuantity: 0,
          unitCode: bom.outputUnitCode || undefined,
          materialCostMinor,
          overheadCostMinor,
          totalCostMinor: materialCostMinor + overheadCostMinor,
          batchNumber: params.batchNumber?.trim() || undefined,
          expiryDate: params.expiryDate?.trim() || undefined,
          notes: params.notes?.trim().slice(0, 400) || undefined,
          status: params.initialStatus || 'planned',
          performedBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'manufacturing.order_create',
      resourceType: 'productionRun',
      resourceId: runId,
      details: `Created production order ${runNumber} (${params.initialStatus || 'planned'})`,
    });
    return runId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `productionRuns/${runId}`);
  }
}

export async function transitionProductionOrderStatus(params: {
  runId: string;
  organizationId: string;
  locationId?: string;
  locationName?: string;
  targetStatus: ProductionRunStatus;
  actualOutputQuantity?: number;
  wastageQuantity?: number;
  batchNumber?: string;
  expiryDate?: string;
  notes?: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  try {
    await runTransaction(db, async (tx) => {
      const runRef = doc(db, 'productionRuns', params.runId);
      const runSnap = await tx.get(runRef);
      if (!runSnap.exists()) throw new Error('Production order not found.');
      const run = runSnap.data() as ProductionRun;
      if (run.status === 'completed' || run.status === 'cancelled') {
        throw new Error(`Production order is already ${run.status}.`);
      }

      if (params.targetStatus !== 'completed') {
        tx.update(
          runRef,
          cleanOptional({
            status: params.targetStatus,
            approvedBy:
              params.targetStatus === 'approved' ? uid : run.approvedBy,
            notes: params.notes?.trim().slice(0, 400) || run.notes,
            updatedAt: serverTimestamp(),
          })
        );
        return;
      }

      const bomSnap = await tx.get(doc(db, 'manufacturingBoms', run.bomId));
      if (!bomSnap.exists()) throw new Error('Bill of Materials recipe not found.');
      const bom = bomSnap.data();

      const orgSnap = await tx.get(doc(db, 'organizations', params.organizationId));
      const allowNegative = orgSnap.exists()
        ? Boolean(orgSnap.data().allowNegativeInventory)
        : false;

      const bomYield = Math.max(0.0001, roundStockQty(Number(bom.batchYieldQuantity || 1)));
      const plannedQty = Math.max(
        0.0001,
        roundStockQty(Number(run.plannedQuantity || run.quantityProduced || bomYield))
      );
      const actualProduced =
        params.actualOutputQuantity !== undefined && params.actualOutputQuantity > 0
          ? roundStockQty(params.actualOutputQuantity)
          : plannedQty;
      const wastageQty =
        params.wastageQuantity !== undefined && params.wastageQuantity > 0
          ? roundStockQty(params.wastageQuantity)
          : 0;

      const ratio = (actualProduced + wastageQty) / bomYield;
      const components = (bom.components as BomComponent[]) || [];
      const productIds = Array.from(
        new Set([bom.outputProductId, ...components.map((c) => c.productId)])
      );
      const effectiveLocId =
        params.locationId?.trim() || run.locationId?.trim() || getDefaultLocationId(run.branchId);

      const [invSnaps, prodSnaps, locSnap, locInvSnaps] = await Promise.all([
        Promise.all(
          productIds.map((pid) =>
            tx.get(doc(db, 'branchInventory', `${run.branchId}_${pid}`))
          )
        ),
        Promise.all(productIds.map((pid) => tx.get(doc(db, 'products', pid)))),
        tx.get(doc(db, 'inventoryLocations', effectiveLocId)),
        Promise.all(
          productIds.map((pid) =>
            tx.get(doc(db, 'locationInventory', getLocationInventoryDocId(effectiveLocId, pid)))
          )
        ),
      ]);

      const invSnapByKey = new Map<string, (typeof invSnaps)[number]>();
      const prodSnapById = new Map<string, (typeof prodSnaps)[number]>();
      const locInvSnapByKey = new Map<string, (typeof locInvSnaps)[number]>();
      const locationSnapById = new Map<string, typeof locSnap>([[effectiveLocId, locSnap]]);
      const resolvedLocName =
        params.locationName?.trim() ||
        run.locationName ||
        (locSnap.exists() ? String(locSnap.data()?.name || effectiveLocId) : undefined);

      productIds.forEach((pid, idx) => {
        invSnapByKey.set(`${run.branchId}_${pid}`, invSnaps[idx]);
        prodSnapById.set(pid, prodSnaps[idx]);
        locInvSnapByKey.set(getLocationInventoryDocId(effectiveLocId, pid), locInvSnaps[idx]);
      });

      const mutations: LedgerMutationInput[] = [];
      let materialCostMinor = 0;

      for (const comp of components) {
        const compProdSnap = prodSnapById.get(comp.productId);
        const compProd = compProdSnap?.exists()
          ? (compProdSnap.data() as Product)
          : null;
        const compInvSnap = invSnapByKey.get(`${run.branchId}_${comp.productId}`);
        const neededBase = computeBomComponentBaseQty(comp, ratio);
        const compUnitCost = Number(
          compInvSnap?.data()?.costPriceMinor ??
            compProd?.costPriceMinor ??
            comp.unitCostMinor ??
            0
        );
        materialCostMinor += Math.round(neededBase * compUnitCost);

        mutations.push({
          branchId: run.branchId,
          locationId: locSnap.exists() ? effectiveLocId : undefined,
          locationName: locSnap.exists() ? resolvedLocName : undefined,
          productId: comp.productId,
          productName: comp.productName,
          movementType: 'production_consumption',
          baseDelta: -neededBase,
          enteredQuantity: roundStockQty(comp.quantityPerUnit * ratio),
          enteredUnit: comp.unitCode || compProd?.baseUnit || compProd?.unit || 'PCS',
          baseUnit: compProd?.baseUnit || compProd?.unit || 'PCS',
          conversionFactor: comp.conversionFactor || 1,
          unitCostMinor: compUnitCost,
          referenceType: 'production_run',
          referenceId: run.runId,
          referenceNumber: run.runNumber,
          reason: `Consumed in production order ${run.runNumber}`,
        });
      }

      const overheadCostMinor = Math.round((bom.overheadCostMinor || 0) * ratio);
      const totalCostMinor = materialCostMinor + overheadCostMinor;
      const unitCostProduced = Math.max(0, Math.round(totalCostMinor / Math.max(0.0001, actualProduced)));

      const outProdSnap = prodSnapById.get(bom.outputProductId);
      const outProd = outProdSnap?.exists() ? (outProdSnap.data() as Product) : null;
      const outInvSnap = invSnapByKey.get(`${run.branchId}_${bom.outputProductId}`);
      const prevOutQty = outInvSnap?.exists()
        ? Number(outInvSnap.data()?.quantityAvailable || 0)
        : 0;
      const prevOutCost = outInvSnap?.exists()
        ? Number(outInvSnap.data()?.costPriceMinor || outProd?.costPriceMinor || 0)
        : Number(outProd?.costPriceMinor || 0);
      const newAvgCostMinor = computeWeightedAverageCostMinor({
        existingQty: Math.max(0, prevOutQty),
        existingUnitCostMinor: prevOutCost,
        receivedBaseQty: actualProduced,
        totalReceivedCostMinor: totalCostMinor,
      });

      mutations.push({
        branchId: run.branchId,
        locationId: locSnap.exists() ? effectiveLocId : undefined,
        locationName: locSnap.exists() ? resolvedLocName : undefined,
        destinationLocationId: locSnap.exists() ? effectiveLocId : undefined,
        productId: bom.outputProductId,
        productName: bom.outputProductName,
        movementType: 'production_output',
        baseDelta: actualProduced,
        enteredQuantity: actualProduced,
        enteredUnit: bom.outputUnitCode || outProd?.baseUnit || outProd?.unit || 'PCS',
        baseUnit: outProd?.baseUnit || outProd?.unit || 'PCS',
        conversionFactor: 1,
        unitCostMinor: unitCostProduced,
        overrideCostPriceMinor: newAvgCostMinor,
        overrideReorderLevel: outProd?.minimumStock ?? 5,
        overrideSellingPriceMinor:
          outInvSnap?.data()?.sellingPriceMinor ??
          outProd?.sellingPriceMinor ??
          Math.round(unitCostProduced * 1.3),
        referenceType: 'production_run',
        referenceId: run.runId,
        referenceNumber: run.runNumber,
        reason: `Produced in order ${run.runNumber}${wastageQty > 0 ? ` (wastage: ${wastageQty})` : ''}`,
      });

      applyStockLedgerMutationsInTx({
        tx,
        organizationId: params.organizationId,
        performedBy: uid,
        allowNegativeInventory: allowNegative,
        invSnapByKey,
        prodSnapById,
        locInvSnapByKey,
        locationSnapById,
        mutations,
      });

      const batchNum = params.batchNumber?.trim() || run.batchNumber;
      const expiryDt = params.expiryDate?.trim() || run.expiryDate;
      if (batchNum && expiryDt) {
        const batId = makeId('bat');
        tx.set(
          doc(db, 'stockBatches', batId),
          cleanOptional({
            batchId: batId,
            organizationId: params.organizationId,
            branchId: run.branchId,
            productId: bom.outputProductId,
            productName: bom.outputProductName,
            sku: bom.outputSku,
            batchNumber: batchNum,
            expiryDate: expiryDt,
            quantityInitial: actualProduced,
            quantityRemaining: actualProduced,
            costPriceMinor: unitCostProduced,
            notes: `Produced in order ${run.runNumber}`,
            status: 'active',
            createdBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      tx.update(
        runRef,
        cleanOptional({
          status: 'completed',
          quantityProduced: actualProduced,
          wastageQuantity: wastageQty,
          materialCostMinor,
          overheadCostMinor,
          totalCostMinor,
          batchNumber: batchNum || undefined,
          expiryDate: expiryDt || undefined,
          notes: params.notes?.trim().slice(0, 400) || run.notes,
          updatedAt: serverTimestamp(),
        })
      );
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      action: `manufacturing.order_${params.targetStatus}`,
      resourceType: 'productionRun',
      resourceId: params.runId,
      details: `Transitioned production order ${params.runId} to ${params.targetStatus}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `productionRuns/${params.runId}`);
  }
}

export async function executeProductionRun(params: {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  bomId: string;
  batchesCount: number;
  wastageQuantity?: number;
  batchNumber?: string;
  expiryDate?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  const runId = makeId('run');
  const runNumber = `PRD-${Date.now().toString(36).toUpperCase()}`;
  const multiplier = Math.max(0.0001, roundStockQty(params.batchesCount || 1));
  const effectiveLocId = params.locationId?.trim() || getDefaultLocationId(params.branchId);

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

      const components = (bom.components as BomComponent[]) || [];
      const productIds = Array.from(
        new Set([bom.outputProductId, ...components.map((c) => c.productId)])
      );
      const [invSnaps, prodSnaps, locSnap, locInvSnaps] = await Promise.all([
        Promise.all(
          productIds.map((pid) =>
            tx.get(doc(db, 'branchInventory', `${params.branchId}_${pid}`))
          )
        ),
        Promise.all(productIds.map((pid) => tx.get(doc(db, 'products', pid)))),
        tx.get(doc(db, 'inventoryLocations', effectiveLocId)),
        Promise.all(
          productIds.map((pid) =>
            tx.get(doc(db, 'locationInventory', getLocationInventoryDocId(effectiveLocId, pid)))
          )
        ),
      ]);

      const invSnapByKey = new Map<string, (typeof invSnaps)[number]>();
      const prodSnapById = new Map<string, (typeof prodSnaps)[number]>();
      const locInvSnapByKey = new Map<string, (typeof locInvSnaps)[number]>();
      const locationSnapById = new Map<string, typeof locSnap>([[effectiveLocId, locSnap]]);
      const resolvedLocName =
        params.locationName?.trim() ||
        (locSnap.exists() ? String(locSnap.data()?.name || effectiveLocId) : undefined);

      productIds.forEach((pid, idx) => {
        invSnapByKey.set(`${params.branchId}_${pid}`, invSnaps[idx]);
        prodSnapById.set(pid, prodSnaps[idx]);
        locInvSnapByKey.set(getLocationInventoryDocId(effectiveLocId, pid), locInvSnaps[idx]);
      });

      const mutations: LedgerMutationInput[] = [];
      let materialCostMinor = 0;

      for (const comp of components) {
        const compProdSnap = prodSnapById.get(comp.productId);
        const compProd = compProdSnap?.exists()
          ? (compProdSnap.data() as Product)
          : null;
        const compInvSnap = invSnapByKey.get(`${params.branchId}_${comp.productId}`);
        const neededBase = computeBomComponentBaseQty(comp, multiplier);
        const compUnitCost = Number(
          compInvSnap?.data()?.costPriceMinor ??
            compProd?.costPriceMinor ??
            comp.unitCostMinor ??
            0
        );
        materialCostMinor += Math.round(neededBase * compUnitCost);

        mutations.push({
          branchId: params.branchId,
          locationId: locSnap.exists() ? effectiveLocId : undefined,
          locationName: locSnap.exists() ? resolvedLocName : undefined,
          productId: comp.productId,
          productName: comp.productName,
          movementType: 'production_consumption',
          baseDelta: -neededBase,
          enteredQuantity: roundStockQty(comp.quantityPerUnit * multiplier),
          enteredUnit: comp.unitCode || compProd?.baseUnit || compProd?.unit || 'PCS',
          baseUnit: compProd?.baseUnit || compProd?.unit || 'PCS',
          conversionFactor: comp.conversionFactor || 1,
          unitCostMinor: compUnitCost,
          referenceType: 'production_run',
          referenceId: runId,
          referenceNumber: runNumber,
          reason: `Consumed in production run ${runNumber}`,
        });
      }

      const grossYield = roundStockQty((bom.batchYieldQuantity || 1) * multiplier);
      const wastageQty =
        params.wastageQuantity && params.wastageQuantity > 0
          ? Math.min(grossYield, roundStockQty(params.wastageQuantity))
          : 0;
      const quantityProduced = Math.max(0.0001, roundStockQty(grossYield - wastageQty));
      const overheadCostMinor = Math.round((bom.overheadCostMinor || 0) * multiplier);
      const totalCostMinor = materialCostMinor + overheadCostMinor;
      const unitCostProduced = Math.max(
        0,
        Math.round(totalCostMinor / Math.max(0.0001, quantityProduced))
      );

      const outProdSnap = prodSnapById.get(bom.outputProductId);
      const outProd = outProdSnap?.exists() ? (outProdSnap.data() as Product) : null;
      const outInvSnap = invSnapByKey.get(`${params.branchId}_${bom.outputProductId}`);
      const prevOutQty = outInvSnap?.exists()
        ? Number(outInvSnap.data()?.quantityAvailable || 0)
        : 0;
      const prevOutCost = outInvSnap?.exists()
        ? Number(outInvSnap.data()?.costPriceMinor || outProd?.costPriceMinor || 0)
        : Number(outProd?.costPriceMinor || 0);
      const newAvgCostMinor = computeWeightedAverageCostMinor({
        existingQty: Math.max(0, prevOutQty),
        existingUnitCostMinor: prevOutCost,
        receivedBaseQty: quantityProduced,
        totalReceivedCostMinor: totalCostMinor,
      });

      mutations.push({
        branchId: params.branchId,
        locationId: locSnap.exists() ? effectiveLocId : undefined,
        locationName: locSnap.exists() ? resolvedLocName : undefined,
        destinationLocationId: locSnap.exists() ? effectiveLocId : undefined,
        productId: bom.outputProductId,
        productName: bom.outputProductName,
        movementType: 'production_output',
        baseDelta: quantityProduced,
        enteredQuantity: quantityProduced,
        enteredUnit: bom.outputUnitCode || outProd?.baseUnit || outProd?.unit || 'PCS',
        baseUnit: outProd?.baseUnit || outProd?.unit || 'PCS',
        conversionFactor: 1,
        unitCostMinor: unitCostProduced,
        overrideCostPriceMinor: newAvgCostMinor,
        overrideReorderLevel: outProd?.minimumStock ?? 5,
        overrideSellingPriceMinor:
          outInvSnap?.data()?.sellingPriceMinor ??
          outProd?.sellingPriceMinor ??
          Math.round(unitCostProduced * 1.3),
        referenceType: 'production_run',
        referenceId: runId,
        referenceNumber: runNumber,
        reason: `Produced in run ${runNumber}${wastageQty > 0 ? ` (wastage: ${wastageQty})` : ''}`,
      });

      applyStockLedgerMutationsInTx({
        tx,
        organizationId: params.organizationId,
        performedBy: uid,
        allowNegativeInventory: allowNegative,
        invSnapByKey,
        prodSnapById,
        locInvSnapByKey,
        locationSnapById,
        mutations,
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
          locationId: locSnap.exists() ? effectiveLocId : params.locationId?.trim() || undefined,
          locationName: locSnap.exists() ? resolvedLocName : params.locationName?.trim() || undefined,
          bomId: params.bomId,
          outputProductId: bom.outputProductId,
          outputProductName: bom.outputProductName,
          plannedQuantity: grossYield,
          quantityProduced,
          wastageQuantity: wastageQty,
          unitCode: bom.outputUnitCode || undefined,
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

    void recordAuditLog({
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
      lastStatusCode: Math.max(0, Math.round(Number(params.httpStatus ?? 0)) || 0),
      lastDeliveredAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
    return deliveryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `webhookDeliveries/${deliveryId}`);
  }
}

// ============================================================================
// 9. Barcode Cycle Counting (Stocktakes) & Automated Accounting Sync
// ============================================================================

function summarizeStocktakeItems(rawItems: StocktakeItem[]) {
  const items = rawItems.slice(0, 300).map((it) => {
    const expectedQty = roundStockQty(it.expectedQty || 0);
    const countedQty = Math.max(0, roundStockQty(it.countedQty || 0));
    const varianceQty = roundStockQty(countedQty - expectedQty);
    const unitCostMinor = Math.max(0, roundCurrencyMinor(it.unitCostMinor || 0));
    return cleanOptional({
      productId: it.productId,
      productName: it.productName.trim().slice(0, 180),
      sku: it.sku.trim().slice(0, 64),
      barcode: it.barcode?.trim() || undefined,
      expectedQty,
      countedQty,
      varianceQty,
      unitCostMinor,
      varianceValueMinor: Math.round(varianceQty * unitCostMinor),
      lastScannedAt: it.lastScannedAt || undefined,
    }) as StocktakeItem;
  });

  const totalExpectedQty = roundStockQty(items.reduce((s, it) => s + it.expectedQty, 0));
  const totalCountedQty = roundStockQty(items.reduce((s, it) => s + it.countedQty, 0));
  const totalVarianceQty = roundStockQty(items.reduce((s, it) => s + it.varianceQty, 0));
  const varianceValueMinor = Math.round(items.reduce((s, it) => s + it.varianceValueMinor, 0));

  return {
    items,
    totalExpectedQty,
    totalCountedQty,
    totalVarianceQty,
    varianceValueMinor,
  };
}

export async function createStocktakeSession(params: {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  notes?: string;
  status?: Extract<StocktakeStatus, 'in_progress' | 'pending_approval'>;
  items: StocktakeItem[];
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  if (params.items.length === 0) {
    throw new Error('Add at least one product to start a stocktake session.');
  }

  const stocktakeId = makeId('stk');
  const stocktakeNumber = `STK-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${stocktakeId.slice(-5).toUpperCase()}`;
  const summary = summarizeStocktakeItems(params.items);

  try {
    await setDoc(
      doc(db, 'stocktakes', stocktakeId),
      cleanOptional({
        stocktakeId,
        stocktakeNumber,
        organizationId: params.organizationId,
        branchId: params.branchId,
        locationId: params.locationId?.trim() || undefined,
        locationName: params.locationName?.trim() || undefined,
        status: params.status || 'in_progress',
        items: summary.items,
        totalExpectedQty: summary.totalExpectedQty,
        totalCountedQty: summary.totalCountedQty,
        totalVarianceQty: summary.totalVarianceQty,
        varianceValueMinor: summary.varianceValueMinor,
        notes: params.notes?.trim().slice(0, 400) || undefined,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'stocktake.create',
      resourceType: 'stocktake',
      resourceId: stocktakeId,
      details: `Started stocktake ${stocktakeNumber} (${summary.items.length} products)`,
    });
    return stocktakeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `stocktakes/${stocktakeId}`);
  }
}

export async function updateStocktakeSession(params: {
  stocktakeId: string;
  status?: Extract<StocktakeStatus, 'in_progress' | 'pending_approval'>;
  items: StocktakeItem[];
  notes?: string;
}): Promise<void> {
  const summary = summarizeStocktakeItems(params.items);
  try {
    await updateDoc(
      doc(db, 'stocktakes', params.stocktakeId),
      cleanOptional({
        items: summary.items,
        totalExpectedQty: summary.totalExpectedQty,
        totalCountedQty: summary.totalCountedQty,
        totalVarianceQty: summary.totalVarianceQty,
        varianceValueMinor: summary.varianceValueMinor,
        status: params.status || 'in_progress',
        notes: params.notes?.trim().slice(0, 400) || undefined,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stocktakes/${params.stocktakeId}`);
  }
}

export async function decideStocktakeSession(params: {
  stocktakeId: string;
  organizationId: string;
  branchId: string;
  decision: 'approved' | 'rejected';
  notes?: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const path = `stocktakes/${params.stocktakeId}`;

  try {
    await runTransaction(db, async (tx) => {
      const stkRef = doc(db, 'stocktakes', params.stocktakeId);
      const orgRef = doc(db, 'organizations', params.organizationId);
      const [stkSnap, orgSnap] = await Promise.all([tx.get(stkRef), tx.get(orgRef)]);
      if (!stkSnap.exists()) throw new Error('Stocktake session not found.');
      const stkData = stkSnap.data();
      if (stkData.status === 'approved' || stkData.status === 'rejected') {
        throw new Error('This stocktake session has already been finalized.');
      }

      if (params.decision === 'rejected') {
        tx.update(
          stkRef,
          cleanOptional({
            status: 'rejected',
            approvedBy: uid,
            notes: params.notes?.trim().slice(0, 400) || stkData.notes,
            updatedAt: serverTimestamp(),
          })
        );
        return;
      }

      if (!orgSnap.exists()) throw new Error('Organization not found.');
      void (orgSnap.data() as Organization);

      const effectiveLocId =
        (stkData.locationId as string | undefined)?.trim() || getDefaultLocationId(params.branchId);
      const locRef = doc(db, 'inventoryLocations', effectiveLocId);
      const items = (Array.isArray(stkData.items) ? stkData.items : []) as StocktakeItem[];
      const invRefs = items.map((it) =>
        doc(db, 'branchInventory', `${params.branchId}_${it.productId}`)
      );
      const locInvRefs = items.map((it) =>
        doc(db, 'locationInventory', getLocationInventoryDocId(effectiveLocId, it.productId))
      );
      const prodRefs = items.map((it) => doc(db, 'products', it.productId));
      const [locSnap, ...allSnaps] = await Promise.all([
        tx.get(locRef),
        ...invRefs.map((r) => tx.get(r)),
        ...prodRefs.map((r) => tx.get(r)),
        ...locInvRefs.map((r) => tx.get(r)),
      ]);
      const invSnaps = allSnaps.slice(0, items.length);
      const prodSnaps = allSnaps.slice(items.length, items.length * 2);
      const locInvSnaps = allSnaps.slice(items.length * 2);
      const locExists = locSnap.exists();
      const resolvedLocName =
        (stkData.locationName as string | undefined) ||
        (locExists ? String(locSnap.data()?.name || effectiveLocId) : undefined);

      const updatedItems: StocktakeItem[] = items.map((it, idx) => {
        const invSnap = invSnaps[idx];
        const prodSnap = prodSnaps[idx];
        const locInvSnap = locInvSnaps[idx];
        const prod = prodSnap.exists() ? (prodSnap.data() as Product) : null;
        const prevBranchQty = invSnap.exists()
          ? roundStockQty(Number(invSnap.data().quantityAvailable || 0))
          : roundStockQty(it.expectedQty || 0);
        const prevLocQty = locInvSnap.exists()
          ? roundStockQty(Number(locInvSnap.data().quantityOnHand || 0))
          : roundStockQty(it.expectedQty || 0);
        const countedQty = Math.max(0, roundStockQty(it.countedQty || 0));
        const varianceQty =
          locExists && stkData.locationId
            ? roundStockQty(countedQty - prevLocQty)
            : roundStockQty(countedQty - prevBranchQty);
        const newBranchQty =
          locExists && stkData.locationId
            ? Math.max(0, roundStockQty(prevBranchQty + varianceQty))
            : countedQty;
        const unitCost = invSnap.exists()
          ? Math.max(0, roundCurrencyMinor(Number(invSnap.data().costPriceMinor || it.unitCostMinor || 0)))
          : Math.max(0, roundCurrencyMinor(it.unitCostMinor || prod?.costPriceMinor || 0));

        if (varianceQty !== 0 || !invSnap.exists() || (locExists && !locInvSnap.exists())) {
          if (invSnap.exists()) {
            tx.update(invRefs[idx], {
              quantityAvailable: newBranchQty,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(invRefs[idx], {
              inventoryId: `${params.branchId}_${it.productId}`,
              organizationId: params.organizationId,
              branchId: params.branchId,
              productId: it.productId,
              quantityAvailable: newBranchQty,
              reorderLevel: Math.max(0, roundStockQty(prod?.minimumStock ?? 5)),
              costPriceMinor: unitCost,
              sellingPriceMinor: Math.max(0, roundCurrencyMinor(prod?.sellingPriceMinor ?? unitCost)),
              updatedAt: serverTimestamp(),
            });
          }

          if (locExists) {
            const locReserved = locInvSnap.exists() ? Number(locInvSnap.data().reservedQuantity || 0) : 0;
            const locNewQty = stkData.locationId ? countedQty : Math.max(0, roundStockQty(prevLocQty + varianceQty));
            const locAvailable = roundStockQty(locNewQty - locReserved);
            if (locInvSnap.exists()) {
              tx.update(locInvRefs[idx], {
                quantityOnHand: locNewQty,
                availableQuantity: locAvailable,
                updatedAt: serverTimestamp(),
              });
            } else {
              tx.set(
                locInvRefs[idx],
                cleanOptional({
                  locationInventoryId: getLocationInventoryDocId(effectiveLocId, it.productId),
                  organizationId: params.organizationId,
                  branchId: params.branchId,
                  locationId: effectiveLocId,
                  productId: it.productId,
                  sku: prod?.sku || it.sku,
                  quantityOnHand: locNewQty,
                  reservedQuantity: 0,
                  availableQuantity: locAvailable,
                  damagedQuantity: 0,
                  inTransitQuantity: 0,
                  expiredQuantity: 0,
                  reorderLevel: Math.max(0, roundStockQty(prod?.minimumStock ?? 5)),
                  costPriceMinor: unitCost,
                  sellingPriceMinor: Math.max(0, roundCurrencyMinor(prod?.sellingPriceMinor ?? unitCost)),
                  updatedAt: serverTimestamp(),
                })
              );
            }
          }

          if (varianceQty !== 0) {
            const movementId = makeId('mov');
            tx.set(
              doc(db, 'stockMovements', movementId),
              cleanOptional({
                movementId,
                organizationId: params.organizationId,
                branchId: params.branchId,
                locationId: locExists ? effectiveLocId : undefined,
                locationName: locExists ? resolvedLocName : undefined,
                productId: it.productId,
                movementType: 'stock_count',
                quantity: varianceQty,
                previousQuantity: locExists && stkData.locationId ? prevLocQty : prevBranchQty,
                newQuantity: locExists && stkData.locationId ? countedQty : newBranchQty,
                baseUnit: prod?.baseUnit || prod?.unit || 'PCS',
                unitCostMinor: unitCost,
                referenceType: 'stocktake',
                referenceId: params.stocktakeId,
                referenceNumber: stkData.stocktakeNumber,
                reason: `Stocktake ${stkData.stocktakeNumber} cycle count adjustment`,
                status: 'posted',
                performedBy: uid,
                createdAt: serverTimestamp(),
              })
            );
          }
        }

        return {
          ...it,
          expectedQty: locExists && stkData.locationId ? prevLocQty : prevBranchQty,
          countedQty,
          varianceQty,
          unitCostMinor: unitCost,
          varianceValueMinor: Math.round(varianceQty * unitCost),
        };
      });

      const summary = summarizeStocktakeItems(updatedItems);
      tx.update(
        stkRef,
        cleanOptional({
          status: 'approved',
          approvedBy: uid,
          items: summary.items,
          totalExpectedQty: summary.totalExpectedQty,
          totalCountedQty: summary.totalCountedQty,
          totalVarianceQty: summary.totalVarianceQty,
          varianceValueMinor: summary.varianceValueMinor,
          notes: params.notes?.trim().slice(0, 400) || stkData.notes,
          updatedAt: serverTimestamp(),
        })
      );
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: `stocktake.${params.decision}`,
      resourceType: 'stocktake',
      resourceId: params.stocktakeId,
      details: `Stocktake ${params.stocktakeId} ${params.decision} by ${uid}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncPendingAccountingJournals(params: {
  organizationId: string;
  accounts: AccountingAccount[];
  existingEntries: JournalEntry[];
  sales: Sale[];
  expenses: Expense[];
  purchases: Purchase[];
  payrollRuns: PayrollRun[];
}): Promise<{ postedCount: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  const { missingAccountCodes, specs } = buildPendingJournalSpecs(params);
  if (missingAccountCodes.length > 0) {
    throw new Error(
      `Missing standard Chart of Accounts codes (${missingAccountCodes.join(', ')}). Seed Ghana Retail COA first.`
    );
  }
  if (specs.length === 0) {
    return { postedCount: 0 };
  }

  let postedCount = 0;
  const chunkSize = 400;
  const batchPrefix = Date.now().toString(36).toUpperCase();

  try {
    for (let offset = 0; offset < specs.length; offset += chunkSize) {
      const slice = specs.slice(offset, offset + chunkSize);
      const batch = writeBatch(db);
      let chunkWrites = 0;

      slice.forEach((spec, idx) => {
        const check = validateJournalEntryLines(spec.lines);
        if (!check.valid) return;
        const entryId = makeId('jrn');
        const entryNumber = `JRN-${batchPrefix}-${String(offset + idx + 1).padStart(3, '0')}`;
        batch.set(
          doc(db, 'journalEntries', entryId),
          cleanOptional({
            entryId,
            organizationId: params.organizationId,
            branchId: spec.branchId,
            entryNumber,
            entryDate: spec.entryDate,
            description: spec.description.trim().slice(0, 300),
            sourceModule: spec.sourceModule,
            referenceId: spec.referenceId,
            lines: spec.lines.map((l) => ({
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
        chunkWrites += 1;
        postedCount += 1;
      });

      if (chunkWrites > 0) {
        await batch.commit();
      }
    }

    if (postedCount > 0) {
      void recordAuditLog({
        organizationId: params.organizationId,
        action: 'accounting.auto_sync',
        resourceType: 'journalEntry',
        resourceId: params.organizationId,
        details: `Auto-posted ${postedCount} balanced journal entries from operations`,
      });
    }

    return { postedCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'journalEntries');
  }
}
