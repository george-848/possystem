import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Search, X } from 'lucide-react';
import {
  EmptyState,
  PageHeader,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useBackOfficeData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { downloadCsvFile } from '../lib/csv';
import { formatDateTime, getDateKey, timestampToDate } from '../lib/money';
import { downloadStructuredPdf } from '../lib/printPdf';

export default function AuditLogsPage() {
  const { organization, authorizedBranches } = useAuth();
  const { auditLogs } = useBackOfficeData();
  const { notify } = useToast();

  const [search, setSearch] = useState('');
  const [resourceFilter, setResourceFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of authorizedBranches) map.set(b.branchId, b.branchName);
    return map;
  }, [authorizedBranches]);

  const resourceTypes = useMemo(() => {
    const set = new Set<string>();
    for (const log of auditLogs) set.add(log.resourceType);
    return Array.from(set).sort();
  }, [auditLogs]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const startMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const endMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    return auditLogs.filter((l) => {
      if (resourceFilter !== 'all' && l.resourceType !== resourceFilter) return false;
      if (branchFilter !== 'all' && l.branchId !== branchFilter) return false;

      if (startMs !== null || endMs !== null) {
        const logDate = timestampToDate(l.createdAt);
        const logMs = logDate.getTime();
        if (Number.isNaN(logMs) || logMs === 0) return false;
        if (startMs !== null && logMs < startMs) return false;
        if (endMs !== null && logMs > endMs) return false;
      }

      if (!q) return true;
      return (
        l.action.toLowerCase().includes(q) ||
        (l.userEmail || '').toLowerCase().includes(q) ||
        l.userId.toLowerCase().includes(q) ||
        l.resourceType.toLowerCase().includes(q) ||
        l.resourceId.toLowerCase().includes(q) ||
        (l.details || '').toLowerCase().includes(q)
      );
    });
  }, [auditLogs, search, resourceFilter, branchFilter, dateFrom, dateTo]);

  const hasActiveFilters =
    search.trim() !== '' ||
    resourceFilter !== 'all' ||
    branchFilter !== 'all' ||
    dateFrom !== '' ||
    dateTo !== '';

  const clearFilters = () => {
    setSearch('');
    setResourceFilter('all');
    setBranchFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  const getBranchLabel = (branchId?: string) => {
    if (!branchId) return 'Organization';
    return branchMap.get(branchId) || branchId;
  };

  const buildFilterSummaryText = () => {
    const branchScope =
      branchFilter === 'all' ? 'All Branches' : branchMap.get(branchFilter) || branchFilter;
    const resourceScope =
      resourceFilter === 'all' ? 'All Resources' : resourceFilter;
    const dateScope =
      dateFrom || dateTo
        ? `${dateFrom || 'Start'} to ${dateTo || 'Present'}`
        : 'All Available Dates';
    const searchScope = search.trim() ? ` · Query: "${search.trim()}"` : '';
    return `Scope: ${branchScope} · Resource: ${resourceScope} · Period: ${dateScope}${searchScope}`;
  };

  const handleExportCsv = () => {
    if (filteredLogs.length === 0) {
      notify('info', 'Nothing to Export', 'No audit events match the current filters.');
      return;
    }

    const filename = `audit_logs_${getDateKey()}`;
    const headers = [
      'Log ID',
      'Timestamp',
      'Actor Email',
      'Actor User ID',
      'Action',
      'Resource Type',
      'Resource ID',
      'Branch',
      'Details',
    ];
    const rows = filteredLogs.map((log) => [
      log.logId,
      formatDateTime(log.createdAt),
      log.userEmail || '',
      log.userId,
      log.action,
      log.resourceType,
      log.resourceId,
      getBranchLabel(log.branchId),
      log.details || '',
    ]);

    downloadCsvFile(filename, headers, rows);
    notify(
      'success',
      'Audit CSV Exported',
      `Exported ${filteredLogs.length} filtered audit event(s) to ${filename}.csv.`
    );
  };

  const handleExportPdf = () => {
    if (filteredLogs.length === 0) {
      notify('info', 'Nothing to Export', 'No audit events match the current filters.');
      return;
    }

    const filename = `audit_logs_${getDateKey()}`;
    const branchScope =
      branchFilter === 'all' ? 'All Branches' : branchMap.get(branchFilter) || branchFilter;
    const resourceScope = resourceFilter === 'all' ? 'All Resources' : resourceFilter;
    const dateScope =
      dateFrom || dateTo
        ? `${dateFrom || 'Start'} - ${dateTo || 'Present'}`
        : 'All Dates';

    downloadStructuredPdf({
      title: 'Security & Compliance Audit Report',
      organizationName: organization?.businessName || 'Multi-Branch POS System',
      subtitle: buildFilterSummaryText(),
      filename,
      orientation: 'landscape',
      summaryItems: [
        { label: 'Exported Events', value: String(filteredLogs.length) },
        { label: 'Branch Scope', value: branchScope },
        { label: 'Resource Type', value: resourceScope },
        { label: 'Date Range', value: dateScope },
      ],
      headers: ['Timestamp', 'Actor', 'Action', 'Resource', 'Branch', 'Details'],
      columnWeights: [1.15, 1.35, 1.1, 1.3, 1.15, 2.55],
      wrapCells: true,
      rows: filteredLogs.map((log) => [
        formatDateTime(log.createdAt),
        log.userEmail || log.userId,
        log.action,
        `${log.resourceType}: ${log.resourceId}`,
        getBranchLabel(log.branchId),
        log.details || '—',
      ]),
      footerNote: 'Confidential — Internal Security & Compliance Audit Report',
    });

    notify(
      'success',
      'Audit PDF Downloaded',
      `Saved ${filteredLogs.length} filtered audit event(s) to ${filename}.pdf.`
    );
  };

  const paginatedLogs = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredLogs.slice(start, start + pageSize);
  }, [filteredLogs, page]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Activity Log"
        subtitle="History of logins, sales, stock changes, and permission updates."
        breadcrumb="Security / Activity Log"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              title={`Export ${filteredLogs.length} filtered audit event(s) as CSV`}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 h-9 px-3.5 text-xs font-semibold text-[#0F172A] dark:text-slate-100 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              title={`Export ${filteredLogs.length} filtered audit event(s) as PDF`}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/25 transition-all whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              Export PDF
            </button>
          </div>
        }
      />

      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search action, user email, resource ID, or event details..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          <select
            aria-label="Filter by resource type"
            value={resourceFilter}
            onChange={(e) => setResourceFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="all">All Resource Types</option>
            {resourceTypes.map((rt) => (
              <option key={rt} value={rt}>
                {rt}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by branch"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="all">All Branches</option>
            {authorizedBranches.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.branchName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-[#E2E8F0] dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <label className="inline-flex items-center gap-1.5">
              <span>From:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-2.5 py-1 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] font-mono text-xs text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span>To:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-2.5 py-1 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] font-mono text-xs text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </label>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <X className="w-3 h-3 text-rose-500" />
                Clear Filters
              </button>
            )}
          </div>

          <p className="text-xs text-[#64748B] dark:text-slate-400 tabular-nums">
            {filteredLogs.length} matching event(s)
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 text-xs font-semibold text-[#64748B] dark:text-slate-300 border-b border-[#E2E8F0] dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Resource</th>
                <th className="py-2.5 px-4">Branch</th>
                <th className="py-2.5 px-4">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
              {paginatedLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8">
                    <EmptyState
                      icon={<FileSpreadsheet className="w-6 h-6 text-[#64748B]" />}
                      title="No audit events match your filter"
                      description="Adjust your search query, resource filter, or date window to view matching trail entries."
                    />
                  </td>
                </tr>
              ) : (
                paginatedLogs.map((log) => (
                  <tr key={log.logId} className="hover:bg-[#F8FAFC]/80 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="py-2.5 px-4 text-xs text-[#64748B] dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-xs">
                      <p className="font-medium text-[#0F172A] dark:text-white">{log.userEmail || log.userId}</p>
                      <p className="font-mono text-[#64748B] dark:text-slate-400">{log.userId.slice(0, 12)}...</p>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-4 text-xs">
                      <span className="font-semibold text-[#0F172A] dark:text-slate-200">{log.resourceType}</span>
                      <span className="block font-mono text-[#64748B] dark:text-slate-400">{log.resourceId}</span>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-[#64748B] dark:text-slate-400">
                      {getBranchLabel(log.branchId)}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-[#0F172A] dark:text-slate-300 max-w-md">
                      {log.details || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={page}
          pageSize={pageSize}
          totalItems={filteredLogs.length}
          onPageChange={setPage}
        />
      </div>
    </div>
  );
}
