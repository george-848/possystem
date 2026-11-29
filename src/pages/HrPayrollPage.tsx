import React, { useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  Calendar,
  Check,
  Download,
  FileText,
  Plus,
  UserCog,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { downloadCsvFile } from '../lib/csv';
import { formatMoney, getDateKey, toMinorUnits } from '../lib/money';
import {
  createEmployee,
  createLeaveRequest,
  createPayrollRun,
  decideLeaveRequest,
  updateEmployeeStatus,
  updatePayrollRunStatus,
} from '../services/enterpriseService';
import type { Employee, LeaveType, PayrollRun, PayrollRunLine } from '../types/pos';

type HrTab = 'employees' | 'leave' | 'payroll';

export default function HrPayrollPage() {
  const { organization, authorizedBranches, activeBranchId, hasPermission } = useAuth();
  const { employees, leaveRequests, payrollRuns, accountingAccounts } = useData();
  const { notify } = useToast();

  const sym = organization?.currencySymbol || 'GH₵';
  const currencyCode = organization?.currency || 'GHS';
  const canManageHr = hasPermission('hr.manage');
  const canApprovePayroll = hasPermission('payroll.approve');

  const [tab, setTab] = useState<HrTab>('employees');

  // Add Employee Modal
  const [showEmpModal, setShowEmpModal] = useState(false);
  const [empBranchId, setEmpBranchId] = useState(activeBranchId);
  const [empCode, setEmpCode] = useState('');
  const [empName, setEmpName] = useState('');
  const [empDept, setEmpDept] = useState('Retail Operations');
  const [empTitle, setEmpTitle] = useState('Sales Associate');
  const [empType, setEmpType] = useState<Employee['employmentType']>('full_time');
  const [empHireDate, setEmpHireDate] = useState(getDateKey());
  const [empBasicStr, setEmpBasicStr] = useState('2500.00');
  const [empAllowStr, setEmpAllowStr] = useState('300.00');
  const [empSsnit, setEmpSsnit] = useState('');
  const [empTin, setEmpTin] = useState('');
  const [empMomo, setEmpMomo] = useState('');
  const [savingEmp, setSavingEmp] = useState(false);

  // Leave Modal
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [lvEmpId, setLvEmpId] = useState('');
  const [lvType, setLvType] = useState<LeaveType>('annual');
  const [lvStart, setLvStart] = useState(getDateKey());
  const [lvEnd, setLvEnd] = useState(getDateKey());
  const [lvDays, setLvDays] = useState('1');
  const [lvReason, setLvReason] = useState('');
  const [savingLeave, setSavingLeave] = useState(false);

  // Payroll Run Form
  const [periodLabel, setPeriodLabel] = useState(getDateKey().slice(0, 7));
  const [payDate, setPayDate] = useState(getDateKey());
  const [generatingPayroll, setGeneratingPayroll] = useState(false);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'active'),
    [employees]
  );

  const branchNameMap = useMemo(
    () => new Map(authorizedBranches.map((b) => [b.branchId, b.branchName])),
    [authorizedBranches]
  );

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !empName.trim() || !empCode.trim()) return;
    setSavingEmp(true);
    try {
      await createEmployee({
        organizationId: organization.organizationId,
        branchId: empBranchId || activeBranchId,
        staffCode: empCode.trim(),
        fullName: empName.trim(),
        department: empDept.trim(),
        jobTitle: empTitle.trim(),
        employmentType: empType,
        hireDate: empHireDate,
        basicSalaryMinor: toMinorUnits(empBasicStr || '0'),
        allowancesMinor: toMinorUnits(empAllowStr || '0'),
        ssnitNumber: empSsnit.trim() || undefined,
        tinNumber: empTin.trim() || undefined,
        momoNumber: empMomo.trim() || undefined,
      });
      notify('success', 'Employee Added', `${empName.trim()} enrolled in HR directory.`);
      setShowEmpModal(false);
      setEmpCode('');
      setEmpName('');
      setEmpSsnit('');
      setEmpTin('');
      setEmpMomo('');
    } catch (err) {
      notify('error', 'Failed', err instanceof Error ? err.message : 'Unable to save employee.');
    } finally {
      setSavingEmp(false);
    }
  };

  const handleCreateLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !lvEmpId) return;
    const emp = employees.find((x) => x.employeeId === lvEmpId);
    if (!emp) return;
    setSavingLeave(true);
    try {
      await createLeaveRequest({
        organizationId: organization.organizationId,
        branchId: emp.branchId,
        employeeId: emp.employeeId,
        employeeName: emp.fullName,
        leaveType: lvType,
        startDate: lvStart,
        endDate: lvEnd,
        daysCount: Number.parseInt(lvDays || '1', 10) || 1,
        reason: lvReason.trim() || undefined,
      });
      notify('success', 'Leave Logged', `Recorded leave request for ${emp.fullName}.`);
      setShowLeaveModal(false);
    } catch (err) {
      notify('error', 'Failed', err instanceof Error ? err.message : 'Unable to submit leave.');
    } finally {
      setSavingLeave(false);
    }
  };

  const handleGeneratePayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    setGeneratingPayroll(true);
    try {
      const id = await createPayrollRun({
        organizationId: organization.organizationId,
        periodLabel: periodLabel.trim(),
        payDate,
        employees,
      });
      setExpandedRunId(id);
      notify('success', 'Payroll Generated', `Calculated SSNIT (5.5% / 13%) and GRA PAYE for ${periodLabel}.`);
    } catch (err) {
      notify('error', 'Payroll Failed', err instanceof Error ? err.message : 'Unable to generate payroll.');
    } finally {
      setGeneratingPayroll(false);
    }
  };

  const handleExportStatutoryRemittance = (run: PayrollRun) => {
    downloadCsvFile(
      `ghana_gra_ssnit_${run.periodLabel}`,
      [
        'Staff Code',
        'Employee Name',
        'Department',
        `Basic (${currencyCode})`,
        `Allowances (${currencyCode})`,
        `Gross (${currencyCode})`,
        `SSNIT Employee 5.5% (${currencyCode})`,
        `SSNIT Employer 13% (${currencyCode})`,
        `Taxable (${currencyCode})`,
        `GRA PAYE (${currencyCode})`,
        `Net Pay (${currencyCode})`,
      ],
      run.lines.map((l) => [
        l.staffCode,
        l.employeeName,
        l.department,
        (l.basicSalaryMinor / 100).toFixed(2),
        (l.allowancesMinor / 100).toFixed(2),
        (l.grossPayMinor / 100).toFixed(2),
        (l.ssnitEmployeeMinor / 100).toFixed(2),
        (l.ssnitEmployerMinor / 100).toFixed(2),
        (l.taxableIncomeMinor / 100).toFixed(2),
        (l.payeTaxMinor / 100).toFixed(2),
        (l.netPayMinor / 100).toFixed(2),
      ])
    );
  };

  const handleDownloadPayslipPdf = (run: PayrollRun, line: PayrollRunLine) => {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(`${organization?.businessName || 'Organization'} — Employee Payslip`, 40, 48);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(`Pay Period: ${run.periodLabel} · Pay Date: ${run.payDate}`, 40, 68);
    doc.text(`Employee: ${line.employeeName} (${line.staffCode}) · ${line.department}`, 40, 84);

    doc.line(40, 98, 555, 98);
    const rows: Array<[string, string]> = [
      ['Basic Salary', formatMoney(line.basicSalaryMinor, sym)],
      ['Allowances', formatMoney(line.allowancesMinor, sym)],
      ['Gross Pay', formatMoney(line.grossPayMinor, sym)],
      ['SSNIT Tier 1/2 Employee (5.5%)', `-${formatMoney(line.ssnitEmployeeMinor, sym)}`],
      ['Taxable Income', formatMoney(line.taxableIncomeMinor, sym)],
      ['GRA PAYE Income Tax', `-${formatMoney(line.payeTaxMinor, sym)}`],
      ['Employer SSNIT Contribution (13% Informational)', formatMoney(line.ssnitEmployerMinor, sym)],
      ['Net Take-Home Pay', formatMoney(line.netPayMinor, sym)],
    ];

    let y = 122;
    for (const [label, val] of rows) {
      doc.setFont('helvetica', label.includes('Net') || label.includes('Gross') ? 'bold' : 'normal');
      doc.text(label, 40, y);
      doc.text(val, 555, y, { align: 'right' });
      y += 22;
    }

    doc.save(`payslip_${line.staffCode}_${run.periodLabel}.pdf`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 font-display flex items-center gap-2">
            <UserCog className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            HRM &amp; Ghana Statutory Payroll
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Staff records, leave approvals, monthly payroll runs with 5.5% / 13% SSNIT &amp; GRA PAYE deductions, and PDF payslips.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageHr && (
            <>
              <button
                type="button"
                disabled={employees.length === 0}
                onClick={() => {
                  setLvEmpId(employees[0]?.employeeId || '');
                  setShowLeaveModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
              >
                <Calendar className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                Log Leave
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmpCode(`EMP-${(employees.length + 1).toString().padStart(3, '0')}`);
                  setShowEmpModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add Employee
              </button>
            </>
          )}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Active Workforce</p>
          <p className="text-lg font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums mt-0.5">
            {activeEmployees.length} / {employees.length}
          </p>
        </div>
        <div className="p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Monthly Base Payroll</p>
          <p className="text-lg font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums mt-0.5">
            {formatMoney(
              activeEmployees.reduce((s, e) => s + e.basicSalaryMinor + e.allowancesMinor, 0),
              sym
            )}
          </p>
        </div>
        <div className="p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Pending Leave</p>
          <p className="text-lg font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-0.5">
            {leaveRequests.filter((l) => l.status === 'pending').length}
          </p>
        </div>
        <div className="p-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Payroll Runs Logged</p>
          <p className="text-lg font-bold text-indigo-700 dark:text-indigo-400 font-mono tabular-nums mt-0.5">
            {payrollRuns.length}
          </p>
        </div>
      </div>

      <div className="border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        <nav className="flex items-center gap-1 min-w-max">
          {(
            [
              ['employees', `Employee Directory (${employees.length})`],
              ['leave', `Leave Management (${leaveRequests.length})`],
              ['payroll', `Monthly Payroll Runs (${payrollRuns.length})`],
            ] as Array<[HrTab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === key
                  ? 'border-indigo-600 text-indigo-700 dark:border-indigo-400 dark:text-indigo-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>

      {/* TAB: EMPLOYEES */}
      {tab === 'employees' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-2.5 font-medium">Staff Code · Name</th>
                  <th className="text-left px-4 py-2.5 font-medium">Branch · Dept</th>
                  <th className="text-left px-4 py-2.5 font-medium">SSNIT / TIN</th>
                  <th className="text-right px-4 py-2.5 font-medium">Basic Salary</th>
                  <th className="text-right px-4 py-2.5 font-medium">Allowances</th>
                  <th className="text-left px-4 py-2.5 font-medium">Status</th>
                  <th className="text-right px-4 py-2.5 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {employees.map((emp) => (
                  <tr key={emp.employeeId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{emp.fullName}</p>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {emp.staffCode} · {emp.jobTitle}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                      {branchNameMap.get(emp.branchId) || emp.branchId} · {emp.department}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {emp.ssnitNumber || 'No SSNIT'} · {emp.tinNumber || 'No TIN'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(emp.basicSalaryMinor, sym)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(emp.allowancesMinor, sym)}
                    </td>
                    <td className="px-4 py-2.5 capitalize font-semibold">
                      <span
                        className={
                          emp.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : emp.status === 'on_leave'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-rose-700 dark:text-rose-400'
                        }
                      >
                        {emp.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {canManageHr && (
                        <select
                          aria-label={`Change status for ${emp.fullName}`}
                          value={emp.status}
                          onChange={(e) =>
                            void updateEmployeeStatus(
                              emp.employeeId,
                              e.target.value as Employee['status']
                            )
                          }
                          className="px-2 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-800"
                        >
                          <option value="active">Active</option>
                          <option value="on_leave">On Leave</option>
                          <option value="terminated">Terminated</option>
                        </select>
                      )}
                    </td>
                  </tr>
                ))}
                {employees.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      No employees enrolled yet. Add your first staff record above.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: LEAVE */}
      {tab === 'leave' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-2.5 font-medium">Employee</th>
                  <th className="text-left px-4 py-2.5 font-medium">Leave Type</th>
                  <th className="text-left px-4 py-2.5 font-medium">Dates</th>
                  <th className="text-right px-4 py-2.5 font-medium">Days</th>
                  <th className="text-left px-4 py-2.5 font-medium">Status</th>
                  <th className="text-right px-4 py-2.5 font-medium">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {leaveRequests.map((lv) => (
                  <tr key={lv.leaveId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-slate-100">
                      {lv.employeeName}
                      {lv.reason && (
                        <p className="text-[11px] font-normal text-slate-500 dark:text-slate-400">{lv.reason}</p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 capitalize">{lv.leaveType}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                      {lv.startDate} → {lv.endDate}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{lv.daysCount}</td>
                    <td className="px-4 py-2.5 capitalize font-semibold">
                      <span
                        className={
                          lv.status === 'approved'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : lv.status === 'rejected'
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }
                      >
                        {lv.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-1.5">
                      {canManageHr && lv.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void decideLeaveRequest(lv.leaveId, 'approved')}
                            className="px-2 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void decideLeaveRequest(lv.leaveId, 'rejected')}
                            className="px-2 py-1 rounded border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-semibold"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {leaveRequests.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      No leave requests recorded.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: PAYROLL RUNS */}
      {tab === 'payroll' && (
        <div className="space-y-3">
          {canManageHr && (
            <form
              onSubmit={(e) => void handleGeneratePayroll(e)}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-wrap items-end gap-3"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Pay Period (YYYY-MM)
                </label>
                <input
                  type="month"
                  required
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  className="h-8 px-2.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Pay Date
                </label>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="h-8 px-2.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
              <button
                type="submit"
                disabled={generatingPayroll || activeEmployees.length === 0}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                {generatingPayroll
                  ? 'Computing SSNIT & PAYE...'
                  : `Generate Payroll (${activeEmployees.length} Active)`}
              </button>
            </form>
          )}

          {payrollRuns.map((run) => {
            const expanded = expandedRunId === run.payrollRunId;
            return (
              <div
                key={run.payrollRunId}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
              >
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Payroll Run {run.periodLabel}{' '}
                      <span className="text-xs font-normal text-slate-500">· Pay Date {run.payDate}</span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                      {run.employeeCount} staff · Gross {formatMoney(run.totalGrossMinor, sym)} · PAYE{' '}
                      {formatMoney(run.totalPayeMinor, sym)} · Net{' '}
                      <strong className="text-emerald-700 dark:text-emerald-400">
                        {formatMoney(run.totalNetPayMinor, sym)}
                      </strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => handleExportStatutoryRemittance(run)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5 text-sky-600" />
                      GRA/SSNIT CSV
                    </button>
                    {canApprovePayroll && run.status === 'draft' && (
                      <button
                        type="button"
                        onClick={() =>
                          void updatePayrollRunStatus({
                            organizationId: organization!.organizationId,
                            payrollRun: run,
                            status: 'approved',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700"
                      >
                        <Check className="w-3.5 h-3.5" /> Approve
                      </button>
                    )}
                    {canApprovePayroll && run.status === 'approved' && (
                      <button
                        type="button"
                        onClick={() =>
                          void updatePayrollRunStatus({
                            organizationId: organization!.organizationId,
                            payrollRun: run,
                            status: 'paid',
                            accounts: accountingAccounts,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                      >
                        Mark Paid &amp; Post Journal
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedRunId(expanded ? null : run.payrollRunId)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-medium"
                    >
                      {expanded ? 'Hide Payslips' : `View Payslips (${run.lines.length})`}
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="text-left px-4 py-2 font-medium">Employee</th>
                          <th className="text-right px-3 py-2 font-medium">Gross</th>
                          <th className="text-right px-3 py-2 font-medium">SSNIT 5.5%</th>
                          <th className="text-right px-3 py-2 font-medium">SSNIT 13% (Emp.)</th>
                          <th className="text-right px-3 py-2 font-medium">GRA PAYE</th>
                          <th className="text-right px-3 py-2 font-medium">Net Pay</th>
                          <th className="text-right px-4 py-2 font-medium">Payslip</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {run.lines.map((line) => (
                          <tr key={line.employeeId}>
                            <td className="px-4 py-2 font-medium text-slate-900 dark:text-slate-100">
                              {line.employeeName}{' '}
                              <span className="font-mono text-[11px] text-slate-400">{line.staffCode}</span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {formatMoney(line.grossPayMinor, sym)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {formatMoney(line.ssnitEmployeeMinor, sym)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">
                              {formatMoney(line.ssnitEmployerMinor, sym)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">
                              {formatMoney(line.payeTaxMinor, sym)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                              {formatMoney(line.netPayMinor, sym)}
                            </td>
                            <td className="px-4 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => handleDownloadPayslipPdf(run, line)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                <FileText className="w-3 h-3 text-indigo-600" />
                                PDF
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add Employee Modal */}
      {showEmpModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => !savingEmp && setShowEmpModal(false)}
        >
          <form
            onSubmit={(e) => void handleCreateEmployee(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-lg w-full p-5 space-y-3 shadow-xl max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h3 className="text-sm font-bold">Enroll Staff Employee</h3>
              <button type="button" onClick={() => setShowEmpModal(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Staff Code *</label>
                <input
                  type="text"
                  required
                  value={empCode}
                  onChange={(e) => setEmpCode(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Branch *</label>
                <select
                  value={empBranchId}
                  onChange={(e) => setEmpBranchId(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                className="w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Department *</label>
                <input
                  type="text"
                  required
                  value={empDept}
                  onChange={(e) => setEmpDept(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Job Title *</label>
                <input
                  type="text"
                  required
                  value={empTitle}
                  onChange={(e) => setEmpTitle(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Employment Type</label>
                <select
                  value={empType}
                  onChange={(e) => setEmpType(e.target.value as Employee['employmentType'])}
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                >
                  <option value="full_time">Full-Time</option>
                  <option value="part_time">Part-Time</option>
                  <option value="contract">Contract</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Hire Date</label>
                <input
                  type="date"
                  required
                  value={empHireDate}
                  onChange={(e) => setEmpHireDate(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Monthly Basic ({sym}) *</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={empBasicStr}
                  onChange={(e) => setEmpBasicStr(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Allowances ({sym})</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={empAllowStr}
                  onChange={(e) => setEmpAllowStr(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                placeholder="SSNIT #"
                value={empSsnit}
                onChange={(e) => setEmpSsnit(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
              />
              <input
                type="text"
                placeholder="GRA TIN"
                value={empTin}
                onChange={(e) => setEmpTin(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
              />
              <input
                type="text"
                placeholder="MoMo Wallet"
                value={empMomo}
                onChange={(e) => setEmpMomo(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowEmpModal(false)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEmp}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingEmp ? 'Saving...' : 'Save Employee'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Log Leave Modal */}
      {showLeaveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => !savingLeave && setShowLeaveModal(false)}
        >
          <form
            onSubmit={(e) => void handleCreateLeave(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-md w-full p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h3 className="text-sm font-bold">Submit Staff Leave Request</h3>
              <button type="button" onClick={() => setShowLeaveModal(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Employee *</label>
              <select
                value={lvEmpId}
                onChange={(e) => setLvEmpId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
              >
                {employees.map((emp) => (
                  <option key={emp.employeeId} value={emp.employeeId}>
                    {emp.fullName} ({emp.staffCode})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Leave Type</label>
                <select
                  value={lvType}
                  onChange={(e) => setLvType(e.target.value as LeaveType)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                >
                  <option value="annual">Annual Leave</option>
                  <option value="sick">Sick Leave</option>
                  <option value="maternity">Maternity</option>
                  <option value="paternity">Paternity</option>
                  <option value="unpaid">Unpaid Leave</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Days Count *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={lvDays}
                  onChange={(e) => setLvDays(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Start Date</label>
                <input
                  type="date"
                  required
                  value={lvStart}
                  onChange={(e) => setLvStart(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">End Date</label>
                <input
                  type="date"
                  required
                  value={lvEnd}
                  onChange={(e) => setLvEnd(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Reason</label>
              <input
                type="text"
                value={lvReason}
                onChange={(e) => setLvReason(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowLeaveModal(false)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingLeave}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingLeave ? 'Submitting...' : 'Submit Leave'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
