import React, { useMemo, useState } from 'react';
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
import { KpiCard, PageHeader } from '../components/ui/EnterprisePrimitives';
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

  const handleDownloadPayslipPdf = async (run: PayrollRun, line: PayrollRunLine) => {
    const { jsPDF } = await import('jspdf');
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
      <PageHeader
        title="HRM & Ghana Statutory Payroll"
        subtitle="Staff records, leave approvals, monthly payroll runs with 5.5% / 13% SSNIT & GRA PAYE deductions, and PDF payslips."
        breadcrumb="People / HR & Payroll"
        actions={
          canManageHr ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={employees.length === 0}
                onClick={() => {
                  setLvEmpId(employees[0]?.employeeId || '');
                  setShowLeaveModal(true);
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 text-xs font-semibold text-[#172033] dark:text-slate-100 disabled:opacity-50 transition-colors"
              >
                <Calendar className="w-3.5 h-3.5 text-[#F59E0B]" />
                Log Leave
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmpCode(`EMP-${(employees.length + 1).toString().padStart(3, '0')}`);
                  setShowEmpModal(true);
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add Employee
              </button>
            </div>
          ) : undefined
        }
      />

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          title="Active Workforce"
          value={`${activeEmployees.length} / ${employees.length}`}
          icon={<UserCog className="w-4 h-4" />}
          iconTone="blue"
        />
        <KpiCard
          title="Monthly Base Payroll"
          value={formatMoney(
            activeEmployees.reduce((s, e) => s + e.basicSalaryMinor + e.allowancesMinor, 0),
            sym
          )}
          icon={<FileText className="w-4 h-4" />}
          iconTone="teal"
        />
        <KpiCard
          title="Pending Leave"
          value={String(leaveRequests.filter((l) => l.status === 'pending').length)}
          icon={<Calendar className="w-4 h-4" />}
          iconTone="warning"
        />
        <KpiCard
          title="Payroll Runs Logged"
          value={String(payrollRuns.length)}
          icon={<Check className="w-4 h-4" />}
          iconTone="success"
        />
      </div>

      <div className="border-b border-[#E2E8F0] dark:border-slate-800 overflow-x-auto">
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
                  ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>

      {/* TAB: EMPLOYEES */}
      {tab === 'employees' && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold">Staff Code · Name</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Branch · Dept</th>
                  <th className="text-left px-4 py-2.5 font-semibold">SSNIT / TIN</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Basic Salary</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Allowances</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {employees.map((emp) => (
                  <tr key={emp.employeeId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-[#172033] dark:text-white">{emp.fullName}</p>
                      <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {emp.staffCode} · {emp.jobTitle}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                      {branchNameMap.get(emp.branchId) || emp.branchId} · {emp.department}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {emp.ssnitNumber || 'No SSNIT'} · {emp.tinNumber || 'No TIN'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#172033] dark:text-white">
                      {formatMoney(emp.basicSalaryMinor, sym)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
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
                          className="px-2.5 py-1 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-600 dark:text-slate-400">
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
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold">Employee</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Leave Type</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Dates</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Days</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {leaveRequests.map((lv) => (
                  <tr key={lv.leaveId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="px-4 py-2.5 font-semibold text-[#172033] dark:text-white">
                      {lv.employeeName}
                      {lv.reason && (
                        <p className="text-[11px] font-normal text-slate-600 dark:text-slate-400">{lv.reason}</p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-slate-700 dark:text-slate-300">{lv.leaveType}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                      {lv.startDate} → {lv.endDate}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#172033] dark:text-white">{lv.daysCount}</td>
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
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 transition-colors"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void decideLeaveRequest(lv.leaveId, 'rejected')}
                            className="px-2.5 py-1 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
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
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-600 dark:text-slate-400">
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
              className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 flex flex-wrap items-end gap-3"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Pay Period (YYYY-MM)
                </label>
                <input
                  type="month"
                  required
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  className="h-9 px-3 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Pay Date
                </label>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="h-9 px-3 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <button
                type="submit"
                disabled={generatingPayroll || activeEmployees.length === 0}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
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
                className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden"
              >
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] dark:border-slate-800">
                  <div>
                    <p className="text-sm font-bold text-[#172033] dark:text-white">
                      Payroll Run {run.periodLabel}{' '}
                      <span className="text-xs font-normal text-slate-600 dark:text-slate-400">· Pay Date {run.payDate}</span>
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums mt-0.5">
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
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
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
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] shadow-sm transition-colors"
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
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 shadow-sm transition-colors"
                      >
                        Mark Paid &amp; Post Journal
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedRunId(expanded ? null : run.payrollRunId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors px-3 py-1.5 text-xs font-semibold"
                    >
                      {expanded ? 'Hide Payslips' : `View Payslips (${run.lines.length})`}
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800">
                        <tr>
                          <th className="text-left px-4 py-2 font-semibold">Employee</th>
                          <th className="text-right px-3 py-2 font-semibold">Gross</th>
                          <th className="text-right px-3 py-2 font-semibold">SSNIT 5.5%</th>
                          <th className="text-right px-3 py-2 font-semibold">SSNIT 13% (Emp.)</th>
                          <th className="text-right px-3 py-2 font-semibold">GRA PAYE</th>
                          <th className="text-right px-3 py-2 font-semibold">Net Pay</th>
                          <th className="text-right px-4 py-2 font-semibold">Payslip</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                        {run.lines.map((line) => (
                          <tr key={line.employeeId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                            <td className="px-4 py-2 font-medium text-[#172033] dark:text-white">
                              {line.employeeName}{' '}
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{line.staffCode}</span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[#172033] dark:text-white">
                              {formatMoney(line.grossPayMinor, sym)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {formatMoney(line.ssnitEmployeeMinor, sym)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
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
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold"
                              >
                                <FileText className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/72 backdrop-blur-xs p-4"
          onClick={() => !savingEmp && setShowEmpModal(false)}
        >
          <form
            onSubmit={(e) => void handleCreateEmployee(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs rounded-2xl max-w-lg w-full p-5 space-y-3 shadow-2xl max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                  <UserPlus className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">Enroll Staff Employee</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowEmpModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Staff Code *</label>
                <input
                  type="text"
                  required
                  value={empCode}
                  onChange={(e) => setEmpCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Branch *</label>
                <select
                  value={empBranchId}
                  onChange={(e) => setEmpBranchId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Department *</label>
                <input
                  type="text"
                  required
                  value={empDept}
                  onChange={(e) => setEmpDept(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Job Title *</label>
                <input
                  type="text"
                  required
                  value={empTitle}
                  onChange={(e) => setEmpTitle(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Employment Type</label>
                <select
                  value={empType}
                  onChange={(e) => setEmpType(e.target.value as Employee['employmentType'])}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="full_time">Full-Time</option>
                  <option value="part_time">Part-Time</option>
                  <option value="contract">Contract</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Hire Date</label>
                <input
                  type="date"
                  required
                  value={empHireDate}
                  onChange={(e) => setEmpHireDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Monthly Basic ({sym}) *</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={empBasicStr}
                  onChange={(e) => setEmpBasicStr(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Allowances ({sym})</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={empAllowStr}
                  onChange={(e) => setEmpAllowStr(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">SSNIT #</label>
                <input
                  type="text"
                  placeholder="Optional"
                  value={empSsnit}
                  onChange={(e) => setEmpSsnit(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">GRA TIN</label>
                <input
                  type="text"
                  placeholder="Optional"
                  value={empTin}
                  onChange={(e) => setEmpTin(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">MoMo Wallet</label>
                <input
                  type="text"
                  placeholder="024 XXX XXXX"
                  value={empMomo}
                  onChange={(e) => setEmpMomo(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowEmpModal(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEmp}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 shadow-sm transition-colors disabled:opacity-50"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/72 backdrop-blur-xs p-4"
          onClick={() => !savingLeave && setShowLeaveModal(false)}
        >
          <form
            onSubmit={(e) => void handleCreateLeave(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                  <Calendar className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">Submit Staff Leave Request</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLeaveModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Employee *</label>
              <select
                value={lvEmpId}
                onChange={(e) => setLvEmpId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Leave Type</label>
                <select
                  value={lvType}
                  onChange={(e) => setLvType(e.target.value as LeaveType)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="annual">Annual Leave</option>
                  <option value="sick">Sick Leave</option>
                  <option value="maternity">Maternity</option>
                  <option value="paternity">Paternity</option>
                  <option value="unpaid">Unpaid Leave</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Days Count *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={lvDays}
                  onChange={(e) => setLvDays(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Start Date</label>
                <input
                  type="date"
                  required
                  value={lvStart}
                  onChange={(e) => setLvStart(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">End Date</label>
                <input
                  type="date"
                  required
                  value={lvEnd}
                  onChange={(e) => setLvEnd(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Reason</label>
              <input
                type="text"
                value={lvReason}
                onChange={(e) => setLvReason(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowLeaveModal(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingLeave}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 shadow-sm transition-colors disabled:opacity-50"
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
