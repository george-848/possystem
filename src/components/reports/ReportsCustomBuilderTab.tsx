import React from 'react';
import { Save, Trash2 } from 'lucide-react';
import { FeatureGate } from '../FeatureGate';
import type { CustomReportDataset } from '../../types/pos';

export interface CustomColumnSchema {
  key: string;
  label: string;
  numeric?: boolean;
}

export interface CustomReportTemplateLite {
  reportId: string;
  name: string;
  dataset: CustomReportDataset;
  selectedColumns: string[];
  sortBy?: string;
  sortDirection: 'asc' | 'desc';
}

export interface ReportsCustomBuilderTabProps {
  datasetSchemas: Record<CustomReportDataset, { label: string; columns: CustomColumnSchema[] }>;
  customDataset: CustomReportDataset;
  onDatasetChange: (dataset: CustomReportDataset) => void;
  customSortBy: string;
  setCustomSortBy: (value: string) => void;
  customSortDir: 'asc' | 'desc';
  setCustomSortDir: (value: 'asc' | 'desc') => void;
  customColumns: string[];
  setCustomColumns: React.Dispatch<React.SetStateAction<string[]>>;
  customTemplateName: string;
  setCustomTemplateName: (value: string) => void;
  savingTemplate: boolean;
  onSaveTemplate: (e: React.FormEvent) => void;
  customReports: CustomReportTemplateLite[];
  onLoadTemplate: (tpl: CustomReportTemplateLite) => void;
  onDeleteTemplate: (reportId: string) => void;
  customBuiltReport: {
    title: string;
    columns: CustomColumnSchema[];
    rows: Array<Array<string | number>>;
  };
}

export function ReportsCustomBuilderTab({
  datasetSchemas,
  customDataset,
  onDatasetChange,
  customSortBy,
  setCustomSortBy,
  customSortDir,
  setCustomSortDir,
  customColumns,
  setCustomColumns,
  customTemplateName,
  setCustomTemplateName,
  savingTemplate,
  onSaveTemplate,
  customReports,
  onLoadTemplate,
  onDeleteTemplate,
  customBuiltReport,
}: ReportsCustomBuilderTabProps) {
  return (
    <div key="custom" className="enterprise-fade-up">
      <FeatureGate feature="custom_reports">
        <div className="space-y-3">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Custom Report Builder
                  </h3>
                  <p className="text-xs text-[#64748B] dark:text-slate-300">
                    Choose a live dataset, select columns, set sort order, and export to CSV or
                    PDF.
                  </p>
                </div>
                <span className="text-xs tabular-nums text-[#2563EB] dark:text-blue-400 font-semibold">
                  {customBuiltReport.rows.length} row(s)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Source Dataset
                  </label>
                  <select
                    value={customDataset}
                    onChange={(e) => onDatasetChange(e.target.value as CustomReportDataset)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {(Object.keys(datasetSchemas) as CustomReportDataset[]).map((key) => (
                      <option key={key} value={key}>
                        {datasetSchemas[key].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Sort By Column
                  </label>
                  <select
                    value={customSortBy}
                    onChange={(e) => setCustomSortBy(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {datasetSchemas[customDataset].columns.map((col) => (
                      <option key={col.key} value={col.key}>
                        {col.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Direction
                  </label>
                  <select
                    value={customSortDir}
                    onChange={(e) => setCustomSortDir(e.target.value as 'asc' | 'desc')}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="desc">Descending (High → Low)</option>
                    <option value="asc">Ascending (Low → High)</option>
                  </select>
                </div>
              </div>

              <div>
                <p className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Visible Columns
                </p>
                <div className="flex flex-wrap gap-2">
                  {datasetSchemas[customDataset].columns.map((col) => {
                    const checked = customColumns.includes(col.key);
                    return (
                      <label
                        key={col.key}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer select-none transition-colors ${
 checked
 ? 'bg-blue-50/90 dark:bg-blue-950/60 border-[#2563EB]/40 dark:border-blue-500/40 text-[#1D4ED8] dark:text-blue-200 font-semibold'
 : 'bg-[#F8FAFC] dark:bg-[#0B1320] border-[#E2E8F0] dark:border-slate-700 text-slate-700 dark:text-slate-300'
 }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setCustomColumns((prev) =>
                              prev.includes(col.key)
                                ? prev.length > 1
                                  ? prev.filter((k) => k !== col.key)
                                  : prev
                                : [...prev, col.key]
                            );
                          }}
                          className="accent-[#2563EB]"
                        />
                        {col.label}
                      </label>
                    );
                  })}
                </div>
              </div>

              <form
                onSubmit={onSaveTemplate}
                className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800"
              >
                <input
                  type="text"
                  required
                  value={customTemplateName}
                  onChange={(e) => setCustomTemplateName(e.target.value)}
                  placeholder="Template name (e.g., Weekly High-Value Accra Sales)"
                  className="flex-1 min-w-[220px] px-3 py-2 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  type="submit"
                  disabled={savingTemplate}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingTemplate ? 'Saving...' : 'Save Template'}
                </button>
              </form>
            </div>

            <div className="lg:col-span-4 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-2.5">
                <h4 className="text-xs font-bold text-[#0F172A] dark:text-white uppercase tracking-wide">
                  Saved Report Templates ({customReports.length})
                </h4>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-56 overflow-y-auto text-xs">
                {customReports.length === 0 ? (
                  <p className="py-6 text-center text-[#64748B] dark:text-slate-300">
                    No saved templates yet.
                  </p>
                ) : (
                  customReports.map((tpl) => (
                    <div
                      key={tpl.reportId}
                      className="py-2 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onLoadTemplate(tpl)}
                        className="text-left min-w-0 flex-1 hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors"
                      >
                        <p className="font-semibold text-[#0F172A] dark:text-slate-100 truncate">
                          {tpl.name}
                        </p>
                        <p className="text-[11px] text-[#64748B] dark:text-slate-300">
                          {datasetSchemas[tpl.dataset]?.label || tpl.dataset} ·{' '}
                          {tpl.selectedColumns.length} cols
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTemplate(tpl.reportId)}
                        title="Delete template"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-3 flex items-center justify-between">
              <h4 className="text-xs font-bold text-[#0F172A] dark:text-white">
                {customBuiltReport.title}
              </h4>
              <span className="text-[11px] text-[#64748B] dark:text-slate-300 font-mono">
                Showing top {Math.min(100, customBuiltReport.rows.length)} of{' '}
                {customBuiltReport.rows.length}
              </span>
            </div>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#F8FAFC] dark:bg-[#0B1320] border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 font-semibold z-10">
                  <tr>
                    {customBuiltReport.columns.map((col) => (
                      <th
                        key={col.key}
                        className={`py-2 px-3 whitespace-nowrap ${col.numeric ? 'text-right' : 'text-left'}`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {customBuiltReport.rows.slice(0, 100).map((row, idx) => (
                    <tr
                      key={idx}
                      className="hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      {row.map((cell, cIdx) => {
                        const isNum = customBuiltReport.columns[cIdx]?.numeric;
                        return (
                          <td
                            key={cIdx}
                            className={`py-2 px-3 whitespace-nowrap ${
                              isNum
                                ? 'text-right tabular-nums text-slate-800 dark:text-slate-200'
                                : 'text-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {cell}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {customBuiltReport.rows.length === 0 && (
                    <tr>
                      <td
                        colSpan={customBuiltReport.columns.length}
                        className="py-8 text-center text-slate-600 dark:text-slate-300"
                      >
                        No records match the current report filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </FeatureGate>
    </div>
  );
}
