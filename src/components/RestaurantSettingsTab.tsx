import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  Monitor,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Table2,
  Trash2,
  UtensilsCrossed,
  Wifi,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime } from '../lib/money';
import { printEscPosLines, printLinesViaBrowser } from '../lib/escposPrinter';
import { loadDiningTables, saveDiningTables } from '../lib/extensionsStore';
import {
  saveExtensionDocCloud,
  subscribeExtensionDocCloud,
} from '../services/extensionsCloudService';
import { getStationTypeLabel } from '../lib/restaurantRouting';
import { updateSystemSettings } from '../services/orgService';
import {
  createPrinterStation,
  deletePrinterStation,
  queueTestPrintJob,
  updatePrinterStation,
  updatePrintJobStatus,
} from '../services/restaurantService';
import type { DiningTable } from '../types/extensions';
import type {
  PrinterConnectionType,
  PrinterStation,
  PrintJob,
  StationType,
} from '../types/pos';

interface RestaurantSettingsTabProps {
  canManage: boolean;
}

const STATION_TYPE_OPTIONS: Array<{ value: StationType; label: string; desc: string }> = [
  { value: 'kitchen', label: 'Kitchen', desc: 'Hot food, grill, prep tickets' },
  { value: 'bar', label: 'Bar', desc: 'Drinks, cocktails, chilled beverages' },
  { value: 'prep', label: 'Prep Station', desc: 'Bakery, coffee, salad, expo' },
  { value: 'cashier', label: 'Cashier', desc: 'Full customer receipt printer' },
];

const CONNECTION_OPTIONS: Array<{ value: PrinterConnectionType; label: string; desc: string }> = [
  {
    value: 'network_bridge',
    label: 'Network Print Bridge (LAN / Wi-Fi)',
    desc: 'Silent automatic printing via local PC/Pi bridge to IP:9100',
  },
  {
    value: 'usb',
    label: 'Direct USB (WebUSB)',
    desc: 'Browser connected directly to a USB thermal printer',
  },
  {
    value: 'serial',
    label: 'Direct Serial (Web Serial)',
    desc: 'COM / serial thermal printer connected to this PC',
  },
  {
    value: 'browser',
    label: 'Station Browser Print Dialog',
    desc: 'Prints via OS driver on the Kitchen/Bar tablet or PC',
  },
];

export function RestaurantSettingsTab({ canManage }: RestaurantSettingsTabProps) {
  const { organization, systemSettings, activeBranchId, authorizedBranches } = useAuth();
  const { inventoryLocations, printers, printJobs } = useCoreData();
  const { notify } = useToast();

  const [selectedBranchId, setSelectedBranchId] = useState(
    activeBranchId || authorizedBranches[0]?.branchId || ''
  );

  // Module toggles
  const [moduleEnabled, setModuleEnabled] = useState(false);
  const [kdsEnabled, setKdsEnabled] = useState(true);
  const [printerRoutingEnabled, setPrinterRoutingEnabled] = useState(true);
  const [orderDetailsEnabled, setOrderDetailsEnabled] = useState(true);
  const [warningMinutes, setWarningMinutes] = useState('10');
  const [savingFlags, setSavingFlags] = useState(false);

  // Printer form modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pName, setPName] = useState('');
  const [pStationType, setPStationType] = useState<StationType>('kitchen');
  const [pWidth, setPWidth] = useState<'58mm' | '80mm'>('80mm');
  const [pConnection, setPConnection] = useState<PrinterConnectionType>('network_bridge');
  const [pHost, setPHost] = useState('');
  const [pPort, setPPort] = useState('9100');
  const [pLocations, setPLocations] = useState<string[]>([]);
  const [pPrintFullReceipt, setPPrintFullReceipt] = useState(false);
  const [pCopies, setPCopies] = useState('1');
  const [pStatus, setPStatus] = useState<'active' | 'inactive'>('active');
  const [savingPrinter, setSavingPrinter] = useState(false);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  // Branch dining tables configuration state
  const [orgTables, setOrgTables] = useState<DiningTable[]>(() =>
    organization?.organizationId ? loadDiningTables(organization.organizationId) : []
  );
  const [newTableNumber, setNewTableNumber] = useState('');
  const [newTableZone, setNewTableZone] = useState('Main Hall');
  const [newTableSeats, setNewTableSeats] = useState('4');

  useEffect(() => {
    const orgId = organization?.organizationId;
    setOrgTables(orgId ? loadDiningTables(orgId) : []);
    if (!orgId) return;
    const unsub = subscribeExtensionDocCloud<DiningTable[]>(orgId, 'dining_tables', (t) => {
      if (Array.isArray(t)) setOrgTables(t);
    });
    return () => {
      unsub();
    };
  }, [organization?.organizationId]);

  useEffect(() => {
    if (!selectedBranchId && (activeBranchId || authorizedBranches[0]?.branchId)) {
      setSelectedBranchId(activeBranchId || authorizedBranches[0]?.branchId || '');
    }
  }, [activeBranchId, authorizedBranches, selectedBranchId]);

  useEffect(() => {
    if (!systemSettings) return;
    setModuleEnabled(Boolean(systemSettings.restaurantModuleEnabled));
    setKdsEnabled(systemSettings.restaurantKdsEnabled !== false);
    setPrinterRoutingEnabled(systemSettings.restaurantPrinterRoutingEnabled !== false);
    setOrderDetailsEnabled(systemSettings.restaurantOrderDetailsEnabled !== false);
    setWarningMinutes(String(systemSettings.restaurantKdsWarningMinutes || 10));
  }, [systemSettings]);

  const branchLocations = useMemo(
    () =>
      inventoryLocations.filter(
        (l) => l.branchId === selectedBranchId && l.status === 'active'
      ),
    [inventoryLocations, selectedBranchId]
  );

  const branchPrinters = useMemo(
    () => printers.filter((p) => p.branchId === selectedBranchId),
    [printers, selectedBranchId]
  );

  const branchJobs = useMemo(
    () => printJobs.filter((j) => j.branchId === selectedBranchId).slice(0, 15),
    [printJobs, selectedBranchId]
  );

  const locationNameById = useMemo(
    () => new Map(inventoryLocations.map((l) => [l.locationId, l.name])),
    [inventoryLocations]
  );

  const selectedBranch = useMemo(
    () => authorizedBranches.find((b) => b.branchId === selectedBranchId) || null,
    [authorizedBranches, selectedBranchId]
  );

  const branchTables = useMemo(
    () => orgTables.filter((t) => t.branchId === (selectedBranchId || 'main')),
    [orgTables, selectedBranchId]
  );

  const branchTableZones = useMemo(
    () => Array.from(new Set(branchTables.map((t) => t.zone))).sort(),
    [branchTables]
  );

  const totalBranchSeats = useMemo(
    () => branchTables.reduce((sum, t) => sum + (Number(t.capacity) || 0), 0),
    [branchTables]
  );

  const handleAddDiningTable = (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !canManage) return;
    const cleaned = newTableNumber.trim().toUpperCase();
    if (!cleaned) return;
    const targetBranch = selectedBranchId || 'main';
    if (
      orgTables.some(
        (t) => t.branchId === targetBranch && t.tableNumber.toUpperCase() === cleaned
      )
    ) {
      notify('error', 'Duplicate Table', `Table ${cleaned} already exists in this branch.`);
      return;
    }
    const created: DiningTable = {
      tableId: `tbl_${Date.now().toString(36)}`,
      organizationId: organization.organizationId,
      branchId: targetBranch,
      tableNumber: cleaned,
      zone: newTableZone.trim() || 'Main Hall',
      capacity: Math.max(1, Math.min(30, Math.round(Number(newTableSeats) || 4))),
      status: 'available',
    };
    const next = [...orgTables, created];
    setOrgTables(next);
    saveDiningTables(organization.organizationId, next);
    void saveExtensionDocCloud(organization.organizationId, 'dining_tables', next).catch(() => {});
    setNewTableNumber('');
    notify('success', 'Table Added', `Table ${created.tableNumber} added to ${created.zone}.`);
  };

  const handleRemoveDiningTable = (tableId: string) => {
    if (!organization || !canManage) return;
    const next = orgTables.filter((t) => t.tableId !== tableId);
    setOrgTables(next);
    saveDiningTables(organization.organizationId, next);
    void saveExtensionDocCloud(organization.organizationId, 'dining_tables', next).catch(() => {});
    notify('info', 'Table Removed', 'Dining table removed from this branch.');
  };

  const handleSaveFlags = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !systemSettings || !canManage) return;
    setSavingFlags(true);
    try {
      await updateSystemSettings(systemSettings.settingId, organization.organizationId, {
        restaurantModuleEnabled: moduleEnabled,
        restaurantKdsEnabled: moduleEnabled ? kdsEnabled : false,
        restaurantPrinterRoutingEnabled: moduleEnabled ? printerRoutingEnabled : false,
        restaurantOrderDetailsEnabled: moduleEnabled ? orderDetailsEnabled : false,
        restaurantKdsWarningMinutes: Math.max(
          1,
          Math.min(120, Math.round(Number(warningMinutes) || 10))
        ),
      });
      notify(
        'success',
        moduleEnabled ? 'Restaurant Mode Enabled' : 'Restaurant Mode Disabled',
        moduleEnabled
          ? 'Kitchen Display, printer routing, and order details settings updated.'
          : 'POS is now in clean retail/supermarket mode with restaurant features hidden.'
      );
    } catch (err) {
      notify(
        'error',
        'Save Failed',
        err instanceof Error ? err.message : 'Unable to save restaurant settings.'
      );
    } finally {
      setSavingFlags(false);
    }
  };

  const openNewPrinter = () => {
    setEditingId(null);
    setPName('');
    setPStationType('kitchen');
    setPWidth('80mm');
    setPConnection('network_bridge');
    setPHost('');
    setPPort('9100');
    setPLocations([]);
    setPPrintFullReceipt(false);
    setPCopies('1');
    setPStatus('active');
    setFormOpen(true);
  };

  const openEditPrinter = (printer: PrinterStation) => {
    setEditingId(printer.printerId);
    setPName(printer.name);
    setPStationType(printer.stationType);
    setPWidth(printer.width);
    setPConnection(printer.connectionType);
    setPHost(printer.host || '');
    setPPort(String(printer.port || 9100));
    setPLocations(printer.assignedLocationIds || []);
    setPPrintFullReceipt(Boolean(printer.printFullReceipt));
    setPCopies(String(printer.copies || 1));
    setPStatus(printer.status);
    setFormOpen(true);
  };

  const toggleLocationSelection = (locId: string) => {
    setPLocations((prev) =>
      prev.includes(locId) ? prev.filter((id) => id !== locId) : [...prev, locId]
    );
  };

  const handleSavePrinter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !selectedBranchId || !canManage) return;
    if (pName.trim().length < 2) {
      notify('error', 'Name Required', 'Enter a printer name (at least 2 characters).');
      return;
    }
    if (pConnection === 'network_bridge' && !pHost.trim()) {
      notify(
        'error',
        'Printer IP Required',
        'Enter the local network IP address or hostname (e.g. 192.168.1.50).'
      );
      return;
    }
    if (!pPrintFullReceipt && pLocations.length === 0) {
      notify(
        'error',
        'Assign a Location',
        'Select at least one location (e.g. Kitchen or Bar) for this printer.'
      );
      return;
    }

    setSavingPrinter(true);
    try {
      const payload = {
        name: pName.trim(),
        stationType: pStationType,
        width: pWidth,
        connectionType: pConnection,
        host: pConnection === 'network_bridge' ? pHost.trim() : undefined,
        port: pConnection === 'network_bridge' ? Math.max(1, Math.min(65535, Number(pPort) || 9100)) : undefined,
        assignedLocationIds: pLocations,
        printFullReceipt: pStationType === 'cashier' ? pPrintFullReceipt : false,
        copies: Math.max(1, Math.min(5, Math.round(Number(pCopies) || 1))),
        status: pStatus,
      };
      if (editingId) {
        await updatePrinterStation(editingId, organization.organizationId, selectedBranchId, payload);
        notify('success', 'Printer Updated', `"${pName.trim()}" saved.`);
      } else {
        await createPrinterStation({
          organizationId: organization.organizationId,
          branchId: selectedBranchId,
          ...payload,
        });
        notify('success', 'Printer Added', `"${pName.trim()}" is ready for routing.`);
      }
      setFormOpen(false);
    } catch (err) {
      notify(
        'error',
        'Save Failed',
        err instanceof Error ? err.message : 'Unable to save printer station.'
      );
    } finally {
      setSavingPrinter(false);
    }
  };

  const handleDeletePrinter = async (printer: PrinterStation) => {
    if (!canManage) return;
    try {
      await deletePrinterStation(
        printer.printerId,
        printer.organizationId,
        printer.branchId,
        printer.name
      );
      notify('success', 'Printer Removed', `"${printer.name}" deleted.`);
    } catch (err) {
      notify(
        'error',
        'Delete Failed',
        err instanceof Error ? err.message : 'Unable to delete printer.'
      );
    }
  };

  const handleTestPrint = async (printer: PrinterStation) => {
    if (!organization) return;
    const cols = printer.width === '58mm' ? 32 : 48;
    const testLines = [
      '='.repeat(cols),
      `${printer.name} - TEST PRINT`.slice(0, cols),
      '='.repeat(cols),
      `Business: ${organization.businessName}`.slice(0, cols),
      `Station:  ${getStationTypeLabel(printer.stationType)}`.slice(0, cols),
      `Branch:   ${selectedBranch?.branchName || 'Branch'}`.slice(0, cols),
      'ROUTING TEST OK',
      '='.repeat(cols),
    ];

    try {
      if (printer.connectionType === 'network_bridge') {
        await queueTestPrintJob({
          printer,
          businessName: organization.businessName,
          branchName: selectedBranch?.branchName,
        });
        notify(
          'success',
          'Test Job Queued',
          `Queued for ${printer.name} (${printer.host}:${printer.port || 9100}). Ensure the local Print Bridge is running.`
        );
      } else if (printer.connectionType === 'usb' || printer.connectionType === 'serial') {
        await printEscPosLines({ lines: testLines, transport: printer.connectionType });
        notify('success', 'Test Sent', `Sent ESC/POS test print to ${printer.name}.`);
      } else {
        printLinesViaBrowser({ title: `Test - ${printer.name}`, lines: testLines, width: printer.width });
      }
    } catch (err) {
      notify(
        'error',
        'Test Print Failed',
        err instanceof Error ? err.message : 'Unable to send test print.'
      );
    }
  };

  const handleRetryJob = async (job: PrintJob) => {
    setBusyJobId(job.jobId);
    try {
      await updatePrintJobStatus(job.jobId, 'queued', job.attempts);
      notify('success', 'Re-queued', `${job.title} returned to the print queue.`);
    } catch (err) {
      notify('error', 'Retry Failed', err instanceof Error ? err.message : 'Unable to re-queue job.');
    } finally {
      setBusyJobId(null);
    }
  };

  const copyBridgeCommand = async () => {
    const cmd = `ORG_ID="${organization?.organizationId || ''}" BRANCH_ID="${selectedBranchId}" node scripts/print-bridge.mjs`;
    try {
      await navigator.clipboard.writeText(cmd);
      notify('success', 'Command Copied', 'Print Bridge launch command copied to clipboard.');
    } catch {
      notify('info', 'Run Command', cmd);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Master Module Switch */}
      <form
        onSubmit={handleSaveFlags}
        className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E2E8F0] dark:border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <span className="inline-flex items-center justify-center rounded-lg bg-amber-50 dark:bg-amber-950/50 w-9 h-9 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5">
              <UtensilsCrossed className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Restaurant, Bar &amp; Kitchen Module
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Optional add-on for restaurants, bars, lounges, and cafés. Keep this OFF for retail shops, supermarkets, and pharmacies to keep the workspace clean.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2.5 cursor-pointer shrink-0 select-none">
            <input
              type="checkbox"
              checked={moduleEnabled}
              disabled={!canManage}
              onChange={(e) => setModuleEnabled(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
            />
            <span className="text-xs font-semibold text-[#0F172A] dark:text-white">
              {moduleEnabled ? 'Enabled' : 'Disabled (Retail Mode)'}
            </span>
          </label>
        </div>

        {moduleEnabled && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 cursor-pointer">
              <input
                type="checkbox"
                checked={kdsEnabled}
                disabled={!canManage}
                onChange={(e) => setKdsEnabled(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded border-slate-300 text-[#2563EB]"
              />
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F172A] dark:text-white">
                  <Monitor className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  Kitchen &amp; Bar Display (KDS)
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Live screens for Kitchen, Bar, and Prep stations filtered by each staff member&apos;s location permission.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 cursor-pointer">
              <input
                type="checkbox"
                checked={printerRoutingEnabled}
                disabled={!canManage}
                onChange={(e) => setPrinterRoutingEnabled(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded border-slate-300 text-[#2563EB]"
              />
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F172A] dark:text-white">
                  <Printer className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Location Printer Routing
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Cashier prints full receipt while Bar and Kitchen printers automatically receive only their own items.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 cursor-pointer">
              <input
                type="checkbox"
                checked={orderDetailsEnabled}
                disabled={!canManage}
                onChange={(e) => setOrderDetailsEnabled(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded border-slate-300 text-[#2563EB]"
              />
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F172A] dark:text-white">
                  <ClipboardList className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Tables, Order Details &amp; Notes
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Enables Table Map, Split Bills &amp; Tips, Dine-In / Takeaway, table picker, and per-item notes in POS.
                </p>
              </div>
            </label>
          </div>
        )}

        {moduleEnabled && (kdsEnabled || orderDetailsEnabled) && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {kdsEnabled ? (
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-400" />
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Highlight tickets as late after
                </label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={warningMinutes}
                  disabled={!canManage}
                  onChange={(e) => setWarningMinutes(e.target.value)}
                  className="w-16 px-2.5 py-1 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-center text-[#0F172A] dark:text-white"
                />
                <span className="text-xs text-slate-500 dark:text-slate-400">minutes</span>
              </div>
            ) : (
              <span />
            )}

            <div className="flex flex-wrap items-center gap-4">
              {systemSettings?.restaurantModuleEnabled && systemSettings?.restaurantOrderDetailsEnabled && (
                <Link
                  to="/table-map"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                >
                  <Table2 className="w-3.5 h-3.5" />
                  Open Table Map &amp; Tips
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              )}
              {systemSettings?.restaurantModuleEnabled && systemSettings?.restaurantKdsEnabled && (
                <Link
                  to="/kds"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                >
                  Open Kitchen &amp; Bar Display
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>
          </div>
        )}

        {canManage && (
          <div className="flex justify-end border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
            <button
              type="submit"
              disabled={savingFlags}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-semibold transition-colors shadow-xs"
            >
              <Save className="w-3.5 h-3.5" />
              {savingFlags ? 'Saving...' : 'Save Module Settings'}
            </button>
          </div>
        )}
      </form>

      {/* Branch Dining Tables & Floor Zones */}
      {systemSettings?.restaurantModuleEnabled && systemSettings?.restaurantOrderDetailsEnabled && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-950/50 w-8 h-8 text-emerald-600 dark:text-emerald-400 shrink-0">
                <Table2 className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Dining Tables &amp; Floor Zones
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {branchTables.length} table(s) &middot; {totalBranchSeats} seats &middot; {branchTableZones.length} zone(s) for {selectedBranch?.branchName || 'this branch'}. Synced directly with Table Map &amp; POS Dine-In picker.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {authorizedBranches.length > 1 && (
                <select
                  value={selectedBranchId}
                  onChange={(e) => setSelectedBranchId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              )}
              <Link
                to="/table-map"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
              >
                <Table2 className="w-3.5 h-3.5" />
                Open Table Map &amp; Tips
              </Link>
            </div>
          </div>

          {canManage && (
            <form onSubmit={handleAddDiningTable} className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Table Label
                </label>
                <input
                  required
                  value={newTableNumber}
                  onChange={(e) => setNewTableNumber(e.target.value)}
                  placeholder="T-01, Booth A"
                  maxLength={24}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F172A] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Floor Zone
                </label>
                <input
                  value={newTableZone}
                  onChange={(e) => setNewTableZone(e.target.value)}
                  placeholder="Main Hall, Patio, VIP"
                  maxLength={40}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F172A] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Seats
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={newTableSeats}
                  onChange={(e) => setNewTableSeats(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[#0F172A] dark:text-white"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 h-[34px] px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Table
              </button>
            </form>
          )}

          {branchTables.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-5 text-center">
              <Table2 className="w-6 h-6 text-slate-400 mx-auto mb-1.5" />
              <p className="text-xs font-semibold text-[#0F172A] dark:text-white">
                No dining tables configured for this branch yet
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Add tables above or manage them live from Table Map &amp; Tips.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
              {branchTables.map((t) => (
                <div
                  key={t.tableId}
                  className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0F172A] dark:text-white truncate">
                      {t.tableNumber}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {t.zone} &middot; {t.capacity} seats
                    </p>
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => handleRemoveDiningTable(t.tableId)}
                      className="p-1 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
                      aria-label={`Remove table ${t.tableNumber}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Branch Printer Stations */}
      {systemSettings?.restaurantModuleEnabled && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center justify-center rounded-lg bg-blue-50 dark:bg-blue-950/50 w-8 h-8 text-[#2563EB] dark:text-blue-400 shrink-0">
                <Printer className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Branch Printer Stations
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Assign Kitchen, Bar, Prep, or Cashier printers to specific branch locations.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {authorizedBranches.length > 1 && (
                <select
                  value={selectedBranchId}
                  onChange={(e) => setSelectedBranchId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              )}
              {canManage && (
                <button
                  type="button"
                  onClick={openNewPrinter}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Printer
                </button>
              )}
            </div>
          </div>

          {branchPrinters.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center">
              <Printer className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-xs font-semibold text-[#0F172A] dark:text-white">
                No printers configured for this branch yet
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Add printers for Bar, Kitchen, and Cashier to automatically route items on checkout.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {branchPrinters.map((printer) => (
                <div
                  key={printer.printerId}
                  className={`rounded-xl border p-4 space-y-2.5 ${
                    printer.status === 'active'
                      ? 'border-[#E2E8F0] dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/30'
                      : 'border-slate-200 dark:border-slate-800 opacity-60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[#0F172A] dark:text-white">
                          {printer.name}
                        </span>
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {getStationTypeLabel(printer.stationType)}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {printer.width}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        {printer.connectionType === 'network_bridge'
                          ? `LAN/Wi-Fi Bridge: ${printer.host || 'Not set'}:${printer.port || 9100}`
                          : printer.connectionType === 'usb'
                            ? 'Direct USB (WebUSB)'
                            : printer.connectionType === 'serial'
                              ? 'Direct Serial (Web Serial)'
                              : 'Station Browser Print Dialog'}
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        printer.status === 'active'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {printer.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {printer.printFullReceipt && (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60">
                        Prints Full Receipt
                      </span>
                    )}
                    {printer.assignedLocationIds.map((locId) => (
                      <span
                        key={locId}
                        className="text-[10px] font-medium px-2 py-0.5 rounded bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-[#E2E8F0] dark:border-slate-700"
                      >
                        {locationNameById.get(locId) || locId}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-[#E2E8F0]/70 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => void handleTestPrint(printer)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                    >
                      <Printer className="w-3 h-3" />
                      Test Print
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditPrinter(printer)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePrinter(printer)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Local Print Bridge Helper & Live Print Queue */}
      {systemSettings?.restaurantModuleEnabled && systemSettings?.restaurantPrinterRoutingEnabled && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-950/50 w-8 h-8 text-emerald-600 dark:text-emerald-400 shrink-0">
                <Wifi className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Local Print Bridge &amp; Recent Queue
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Run <code className="font-mono">scripts/print-bridge.mjs</code> on one PC/Raspberry Pi inside the branch Wi-Fi for silent LAN printing to Bar &amp; Kitchen thermal printers.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void copyBridgeCommand()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
            >
              <Copy className="w-3 h-3" />
              Copy Launch Command
            </button>
          </div>

          {branchJobs.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
              No print jobs queued for this branch yet. Complete a sale or click Test Print above.
            </p>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {branchJobs.map((job) => (
                <div key={job.jobId} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">
                        {job.title}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {job.printerName}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {job.transactionNumber} &middot; {formatDateTime(job.createdAt)}
                      {job.lastError ? ` · Error: ${job.lastError}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                        job.status === 'printed'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : job.status === 'failed'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {job.status === 'printed' && <CheckCircle2 className="w-3 h-3" />}
                      {job.status}
                    </span>
                    {job.status === 'failed' && (
                      <button
                        type="button"
                        disabled={busyJobId === job.jobId}
                        onClick={() => void handleRetryJob(job)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Retry
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Printer Editor Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSavePrinter}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E8F0] dark:border-slate-800">
              <h4 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {editingId ? 'Edit Printer Station' : 'Add Printer Station'}
              </h4>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Printer Name
                  </label>
                  <input
                    required
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    placeholder="e.g. Kitchen Thermal"
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Station Type
                  </label>
                  <select
                    value={pStationType}
                    onChange={(e) => {
                      const next = e.target.value as StationType;
                      setPStationType(next);
                      setPPrintFullReceipt(next === 'cashier');
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                  >
                    {STATION_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label} — {opt.desc}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Paper Width
                  </label>
                  <select
                    value={pWidth}
                    onChange={(e) => setPWidth(e.target.value as '58mm' | '80mm')}
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                  >
                    <option value="80mm">80mm (48 cols)</option>
                    <option value="58mm">58mm (32 cols)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Copies
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={pCopies}
                    onChange={(e) => setPCopies(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Status
                  </label>
                  <select
                    value={pStatus}
                    onChange={(e) => setPStatus(e.target.value as 'active' | 'inactive')}
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Connection Mode
                </label>
                <select
                  value={pConnection}
                  onChange={(e) => setPConnection(e.target.value as PrinterConnectionType)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                >
                  {CONNECTION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  {CONNECTION_OPTIONS.find((o) => o.value === pConnection)?.desc}
                </p>
              </div>

              {pConnection === 'network_bridge' && (
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Printer LAN IP / Hostname
                    </label>
                    <input
                      required
                      value={pHost}
                      onChange={(e) => setPHost(e.target.value)}
                      placeholder="192.168.1.50"
                      className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-[#0F172A] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Port
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={pPort}
                      onChange={(e) => setPPort(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-[#0F172A] dark:text-white"
                    />
                  </div>
                </div>
              )}

              {pStationType === 'cashier' && (
                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pPrintFullReceipt}
                    onChange={(e) => setPPrintFullReceipt(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded border-slate-300 text-[#2563EB]"
                  />
                  <div>
                    <span className="text-xs font-semibold text-[#0F172A] dark:text-white">
                      Print full customer receipt (all items + prices)
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Turn this on for the cashier counter printer while keeping it off for Kitchen &amp; Bar printers.
                    </p>
                  </div>
                </label>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                  Assigned Locations
                </label>
                {branchLocations.length === 0 ? (
                  <p className="text-xs text-slate-500">No active locations found in this branch.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {branchLocations.map((loc) => (
                      <label
                        key={loc.locationId}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer text-xs text-[#0F172A] dark:text-slate-200"
                      >
                        <input
                          type="checkbox"
                          checked={pLocations.includes(loc.locationId)}
                          onChange={() => toggleLocationSelection(loc.locationId)}
                          className="w-3.5 h-3.5 rounded border-slate-300 text-[#2563EB]"
                        />
                        <span className="truncate">{loc.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[#E2E8F0] dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPrinter}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-semibold"
              >
                <Save className="w-3.5 h-3.5" />
                {savingPrinter ? 'Saving...' : editingId ? 'Save Changes' : 'Add Printer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
