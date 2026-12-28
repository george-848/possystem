import React, { useEffect, useMemo, useState } from 'react';
import {
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { KpiCard, PageHeader, StatusBadge } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import {
  appendBackupHistory,
  loadBackupHistory,
} from '../lib/extensionsStore';
import {
  loadExtensionDocCloud,
  restoreTenantBackupToFirestore,
  saveExtensionDocCloud,
} from '../services/extensionsCloudService';
import { formatDateTime } from '../lib/money';
import type { BackupSnapshotMeta } from '../types/extensions';
import { isCashierOnlyRole } from '../lib/permissions';

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
}

export default function BackupCenterPage() {
  const { organization, userProfile, hasPermission, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const data = useData();
  const { notify } = useToast();

  const orgId = organization?.organizationId || '';
  const canRestore = hasPermission('settings.manage');
  const [history, setHistory] = useState<BackupSnapshotMeta[]>(() => loadBackupHistory(orgId));
  const [restoring, setRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState('');
  const [restorePreview, setRestorePreview] = useState<{
    filename: string;
    organizationId?: string;
    createdAt?: string;
    counts: Array<{ module: string; count: number }>;
    rawCollections: Record<string, unknown[]>;
    valid: boolean;
  } | null>(null);

  useEffect(() => {
    if (!orgId) return;
    let active = true;
    void loadExtensionDocCloud<BackupSnapshotMeta[]>(
      orgId,
      'backup_history',
      loadBackupHistory(orgId)
    ).then((loaded) => {
      if (active && Array.isArray(loaded)) setHistory(loaded);
    });
    return () => {
      active = false;
    };
  }, [orgId]);

  const moduleCounts = useMemo(
    () => [
      { key: 'products', label: 'Products', rows: data.products },
      { key: 'categories', label: 'Categories', rows: data.categories },
      { key: 'branchInventory', label: 'Branch Inventory', rows: data.branchInventory },
      { key: 'sales', label: 'Sales', rows: data.sales },
      { key: 'customers', label: 'Customers', rows: data.customers },
      { key: 'suppliers', label: 'Suppliers', rows: data.suppliers },
      { key: 'purchases', label: 'Purchases', rows: data.purchases },
      { key: 'expenses', label: 'Expenses', rows: data.expenses },
      { key: 'stocktakes', label: 'Stocktakes', rows: data.stocktakes },
      { key: 'accountingAccounts', label: 'Chart of Accounts', rows: data.accountingAccounts },
      { key: 'journalEntries', label: 'Journal Entries', rows: data.journalEntries },
      { key: 'employees', label: 'Employees', rows: data.employees },
    ],
    [data]
  );

  const totalRecords = moduleCounts.reduce((s, m) => s + m.rows.length, 0);

  const handleExportFullJson = () => {
    const payload = {
      format: 'skymaxpos_tenant_backup_v1',
      organizationId: orgId,
      businessName: organization?.businessName,
      exportedAtIso: new Date().toISOString(),
      exportedBy: userProfile?.fullName || userProfile?.email || 'Admin',
      collections: Object.fromEntries(moduleCounts.map((m) => [m.key, m.rows])),
    };
    const json = JSON.stringify(payload, null, 2);
    const filename = `skymaxpos-backup-${orgId.slice(0, 8)}-${new Date().toISOString().slice(0, 10)}.json`;
    triggerDownload(filename, json, 'application/json');
    const updated = appendBackupHistory(orgId, {
      backupId: `bkp_${Date.now().toString(36)}`,
      organizationId: orgId,
      filename,
      recordCount: totalRecords,
      sizeBytes: new Blob([json]).size,
      includedModules: moduleCounts.map((m) => m.label),
      createdBy: userProfile?.fullName || 'Admin',
      createdAtIso: new Date().toISOString(),
    });
    setHistory(updated);
    void saveExtensionDocCloud(orgId, 'backup_history', updated).catch(() => {});
    notify('success', 'Full Backup Exported', `Downloaded ${totalRecords.toLocaleString()} record(s) to ${filename}.`);
  };

  const handleExportModuleCsv = (key: string, label: string, rows: unknown[]) => {
    const flat = (rows as Array<Record<string, unknown>>).map((r) => {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v == null) {
          copy[k] = v;
        }
      }
      return copy;
    });
    if (flat.length === 0) {
      notify('info', 'No Rows', `There are no ${label.toLowerCase()} records to export.`);
      return;
    }
    triggerDownload(`${key}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(flat), 'text/csv;charset=utf-8');
    notify('success', 'CSV Exported', `${flat.length} ${label.toLowerCase()} row(s) downloaded.`);
  };

  const handleInspectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        format?: string;
        organizationId?: string;
        exportedAtIso?: string;
        collections?: Record<string, unknown[]>;
      };
      const collections = parsed.collections || {};
      const counts = Object.entries(collections).map(([module, arr]) => ({
        module,
        count: Array.isArray(arr) ? arr.length : 0,
      }));
      const valid =
        parsed.format === 'skymaxpos_tenant_backup_v1' &&
        (!parsed.organizationId || parsed.organizationId === orgId) &&
        counts.length > 0;
      setRestorePreview({
        filename: file.name,
        organizationId: parsed.organizationId,
        createdAt: parsed.exportedAtIso,
        counts,
        rawCollections: collections,
        valid,
      });
      setRestoreProgress('');
      notify(valid ? 'success' : 'error', valid ? 'Backup Validated' : 'Validation Failed', valid ? 'Tenant archive matches your organization. Ready to restore.' : 'Archive format or tenant ID does not match.');
    } catch {
      notify('error', 'Invalid File', 'Selected file is not valid JSON.');
    }
    e.target.value = '';
  };

  const handleExecuteRestore = async () => {
    if (!restorePreview?.valid || !canRestore) return;
    setRestoring(true);
    setRestoreProgress('Starting cloud restore...');
    try {
      const res = await restoreTenantBackupToFirestore(
        orgId,
        restorePreview.rawCollections,
        (colName, count) => setRestoreProgress(`Restored ${count.toLocaleString()} record(s) (latest: ${colName})`)
      );
      setRestoreProgress(`Completed: ${res.restoredCount.toLocaleString()} restored, ${res.skippedCount} skipped.`);
      notify('success', 'Backup Restored', `Merged ${res.restoredCount.toLocaleString()} record(s) into Cloud Firestore.`);
    } catch (err) {
      setRestoreProgress('');
      notify('error', 'Restore Failed', err instanceof Error ? err.message : 'Unable to restore archive.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Backup & Export"
        subtitle="Download backups, export CSV files, and restore validated tenant archives."
        breadcrumb="Admin / Backup"
        icon={<DatabaseBackup className="w-5 h-5" />}
        actions={
          <button
            type="button"
            onClick={handleExportFullJson}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" /> Export Full JSON Backup
          </button>
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard title="Total Live Records" value={totalRecords.toLocaleString()} icon={<DatabaseBackup className="w-4 h-4" />} iconTone="blue" />
        <KpiCard title="Modules Covered" value={moduleCounts.length} icon={<FileSpreadsheet className="w-4 h-4" />} iconTone="teal" />
        <KpiCard title="Exported Archives" value={history.length} icon={<Download className="w-4 h-4" />} iconTone="indigo" />
        <KpiCard title="Tenant Scope" value={orgId.slice(0, 10) || '—'} icon={<ShieldCheck className="w-4 h-4" />} iconTone="success" />
      </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Per-Module CSV Exports</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {moduleCounts.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => handleExportModuleCsv(m.key, m.label, m.rows)}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 hover:bg-[#F8FAFC] dark:hover:bg-slate-800/60 transition-colors"
              >
                <span className="font-semibold text-[#0F172A] dark:text-white">{m.label}</span>
                <span className="font-mono text-slate-500">{m.rows.length} rows ↓</span>
              </button>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Validate &amp; Restore Backup Archive</h3>
          <p className="text-slate-500 dark:text-slate-400">
            Select a previously exported <code className="font-mono">skymaxpos-backup-*.json</code> file to validate integrity and safely merge records back into your tenant database.
          </p>
          <label className="flex flex-col items-center justify-center gap-2 p-6 border-2 border-dashed border-[#E2E8F0] dark:border-slate-700 rounded-xl cursor-pointer hover:border-[#2563EB] transition-colors">
            <Upload className="w-6 h-6 text-[#2563EB]" />
            <span className="font-semibold text-[#0F172A] dark:text-white">Choose Backup JSON File</span>
            <input type="file" accept=".json,application/json" onChange={(e) => void handleInspectBackupFile(e)} className="hidden" />
          </label>
          {restorePreview && (
            <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold truncate">{restorePreview.filename}</span>
                <StatusBadge tone={restorePreview.valid ? 'success' : 'danger'}>
                  {restorePreview.valid ? 'Valid Tenant Archive' : 'Mismatch / Invalid'}
                </StatusBadge>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                {restorePreview.counts.map((c) => (
                  <div key={c.module}>
                    {c.module}: <strong>{c.count}</strong>
                  </div>
                ))}
              </div>
              {restoreProgress && (
                <p className="text-[11px] font-medium text-[#2563EB]">{restoreProgress}</p>
              )}
              {restorePreview.valid && canRestore && (
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => void handleExecuteRestore()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {restoring ? 'Restoring...' : 'Restore Into Cloud Database'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Backup Export History ({history.length})</h3>
        </div>
        <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
          {history.map((b) => (
            <div key={b.backupId} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-mono font-bold text-[#2563EB]">{b.filename}</p>
                <p className="text-slate-500">
                  {b.recordCount.toLocaleString()} records · {(b.sizeBytes / 1024).toFixed(1)} KB · By {b.createdBy} · {formatDateTime(b.createdAtIso)}
                </p>
              </div>
              <StatusBadge tone="success">Exported</StatusBadge>
            </div>
          ))}
          {history.length === 0 && <p className="p-6 text-center text-xs text-slate-500">No backup archives exported yet.</p>}
        </div>
      </div>
    </div>
  );
}
