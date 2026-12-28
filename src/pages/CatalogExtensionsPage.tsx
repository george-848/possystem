import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Layers,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { KpiCard, PageHeader, StatusBadge } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import {
  buildVariantSku,
  computeWarrantyExpiryDate,
  generateVariantCombinations,
  getWarrantyRemainingDays,
  loadModifierGroups,
  loadProductVariants,
  loadSerialUnits,
  loadWarrantyClaims,
  saveModifierGroups,
  saveProductVariants,
  saveSerialUnits,
  saveWarrantyClaims,
} from '../lib/extensionsStore';
import {
  saveExtensionDocCloud,
  subscribeExtensionDocCloud,
} from '../services/extensionsCloudService';
import { formatMoney, toMinorUnits } from '../lib/money';
import type {
  ModifierGroup,
  ModifierOption,
  ProductVariant,
  SerialUnitRecord,
  SerialUnitStatus,
  WarrantyClaim,
} from '../types/extensions';
import { isCashierOnlyRole } from '../lib/permissions';

type ActiveTab = 'variants' | 'modifiers' | 'serials';

const SERIAL_STATUS_TONE: Record<SerialUnitStatus, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  in_stock: 'success',
  reserved: 'info',
  sold: 'neutral',
  returned: 'warning',
  warranty_repair: 'warning',
  scrapped: 'danger',
};

export default function CatalogExtensionsPage() {
  const { organization, activeBranchId, hasPermission, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { products } = useCoreData();
  const { notify } = useToast();

  const orgId = organization?.organizationId || '';
  const sym = organization?.currencySymbol || 'GH₵';
  const canEdit = hasPermission('products.create') || hasPermission('products.edit') || hasPermission('inventory.adjust');

  const [tab, setTab] = useState<ActiveTab>('variants');
  const [search, setSearch] = useState('');

  // Variants state
  const [variants, setVariants] = useState<ProductVariant[]>(() => loadProductVariants(orgId));
  const [varProductId, setVarProductId] = useState('');
  const [axis1Name, setAxis1Name] = useState('Size');
  const [axis1Values, setAxis1Values] = useState('S, M, L');
  const [axis2Name, setAxis2Name] = useState('Color');
  const [axis2Values, setAxis2Values] = useState('Black, Blue');
  const [varStockStr, setVarStockStr] = useState('10');

  // Modifiers state
  const [modifiers, setModifiers] = useState<ModifierGroup[]>(() => loadModifierGroups(orgId));
  const [modName, setModName] = useState('');
  const [modMode, setModMode] = useState<'single' | 'multiple'>('multiple');
  const [modRequired, setModRequired] = useState(false);
  const [modOptionsText, setModOptionsText] = useState('Extra Cheese:5, No Onions:0, Spicy Sauce:3');

  // Serial / IMEI & Warranty state
  const [serials, setSerials] = useState<SerialUnitRecord[]>(() => loadSerialUnits(orgId));
  const [claims, setClaims] = useState<WarrantyClaim[]>(() => loadWarrantyClaims(orgId));
  const [serProductId, setSerProductId] = useState('');
  const [serNumber, setSerNumber] = useState('');
  const [serImei2, setSerImei2] = useState('');
  const [serWarrantyMonths, setSerWarrantyMonths] = useState('12');

  const [claimSerialId, setClaimSerialId] = useState('');
  const [claimIssue, setClaimIssue] = useState('');
  const [claimCustomer, setClaimCustomer] = useState('');

  useEffect(() => {
    if (!orgId) return;
    const unsubs = [
      subscribeExtensionDocCloud<ProductVariant[]>(orgId, 'variants', (v) => Array.isArray(v) && setVariants(v)),
      subscribeExtensionDocCloud<ModifierGroup[]>(orgId, 'modifiers', (m) => Array.isArray(m) && setModifiers(m)),
      subscribeExtensionDocCloud<SerialUnitRecord[]>(orgId, 'serial_units', (s) => Array.isArray(s) && setSerials(s)),
      subscribeExtensionDocCloud<WarrantyClaim[]>(orgId, 'warranty_claims', (c) => Array.isArray(c) && setClaims(c)),
    ];
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [orgId]);

  const persistVariants = (next: ProductVariant[]) => {
    setVariants(next);
    saveProductVariants(orgId, next);
    void saveExtensionDocCloud(orgId, 'variants', next).catch(() => {});
  };

  const persistModifiers = (next: ModifierGroup[]) => {
    setModifiers(next);
    saveModifierGroups(orgId, next);
    void saveExtensionDocCloud(orgId, 'modifiers', next).catch(() => {});
  };

  const persistSerials = (next: SerialUnitRecord[]) => {
    setSerials(next);
    saveSerialUnits(orgId, next);
    void saveExtensionDocCloud(orgId, 'serial_units', next).catch(() => {});
  };

  const persistClaims = (next: WarrantyClaim[]) => {
    setClaims(next);
    saveWarrantyClaims(orgId, next);
    void saveExtensionDocCloud(orgId, 'warranty_claims', next).catch(() => {});
  };

  const handleGenerateVariants = (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    const prod = products.find((p) => p.productId === varProductId);
    if (!prod) {
      notify('error', 'Select Product', 'Choose a base product before generating variants.');
      return;
    }
    const combos = generateVariantCombinations([
      { name: axis1Name, values: axis1Values.split(',') },
      { name: axis2Name, values: axis2Values.split(',') },
    ]);
    if (combos.length === 0) {
      notify('error', 'No Options', 'Enter at least one attribute name and comma-separated values.');
      return;
    }
    const existingSkus = new Set(variants.map((v) => v.sku.toUpperCase()));
    const stockNum = Math.max(0, Math.round(Number(varStockStr) || 0));
    const created: ProductVariant[] = [];
    for (const attrs of combos) {
      const sku = buildVariantSku(prod.sku || prod.name.slice(0, 4), attrs);
      if (existingSkus.has(sku.toUpperCase())) continue;
      existingSkus.add(sku.toUpperCase());
      created.push({
        variantId: `var_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        organizationId: orgId,
        productId: prod.productId,
        productName: prod.name,
        sku,
        attributes: attrs,
        costPriceMinor: prod.costPriceMinor,
        sellingPriceMinor: prod.sellingPriceMinor,
        stockQty: stockNum,
        status: 'active',
        createdAtIso: new Date().toISOString(),
      });
    }
    if (created.length === 0) {
      notify('info', 'Already Exists', 'All generated variant SKUs already exist.');
      return;
    }
    persistVariants([...created, ...variants]);
    notify('success', 'Variants Generated', `Created ${created.length} SKU variant(s) for ${prod.name}.`);
  };

  const handleAddModifierGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !modName.trim()) return;
    const options: ModifierOption[] = modOptionsText
      .split(',')
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk, idx) => {
        const [labelPart, pricePart] = chunk.split(':');
        return {
          optionId: `opt_${Date.now().toString(36)}_${idx}`,
          name: (labelPart || '').trim(),
          priceDeltaMinor: Math.max(0, toMinorUnits(Number(pricePart || 0) || 0)),
          isDefault: idx === 0 && modRequired,
        };
      })
      .filter((o) => o.name);

    if (options.length === 0) {
      notify('error', 'Options Required', 'Provide options as Name:Price separated by commas.');
      return;
    }

    const group: ModifierGroup = {
      groupId: `mod_${Date.now().toString(36)}`,
      organizationId: orgId,
      name: modName.trim(),
      selectionMode: modMode,
      required: modRequired,
      minSelections: modRequired ? 1 : 0,
      maxSelections: modMode === 'single' ? 1 : options.length,
      options,
      linkedProductIds: [],
      status: 'active',
      createdAtIso: new Date().toISOString(),
    };
    persistModifiers([group, ...modifiers]);
    setModName('');
    notify('success', 'Modifier Group Saved', `${group.name} added with ${options.length} option(s).`);
  };

  const handleRegisterSerial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    const prod = products.find((p) => p.productId === serProductId);
    const cleanSerial = serNumber.trim().toUpperCase();
    if (!prod || !cleanSerial) {
      notify('error', 'Missing Fields', 'Select a product and enter a serial number or IMEI.');
      return;
    }
    if (serials.some((s) => s.serialNumber.toUpperCase() === cleanSerial)) {
      notify('error', 'Duplicate Serial', `${cleanSerial} is already registered.`);
      return;
    }
    const now = new Date().toISOString();
    const record: SerialUnitRecord = {
      serialId: `ser_${Date.now().toString(36)}`,
      organizationId: orgId,
      branchId: activeBranchId || 'main',
      productId: prod.productId,
      productName: prod.name,
      sku: prod.sku,
      serialNumber: cleanSerial,
      imei2: serImei2.trim().toUpperCase() || undefined,
      status: 'in_stock',
      warrantyMonths: Math.max(0, Math.round(Number(serWarrantyMonths) || 0)),
      createdAtIso: now,
      updatedAtIso: now,
    };
    persistSerials([record, ...serials]);
    setSerNumber('');
    setSerImei2('');
    notify('success', 'Unit Registered', `Serial ${record.serialNumber} added to inventory registry.`);
  };

  const handleUpdateSerialStatus = (serialId: string, nextStatus: SerialUnitStatus) => {
    const now = new Date().toISOString();
    const next = serials.map((s) => {
      if (s.serialId !== serialId) return s;
      const shouldStartWarranty = nextStatus === 'sold' && !s.warrantyExpiresAt && s.warrantyMonths > 0;
      return {
        ...s,
        status: nextStatus,
        soldAtIso: nextStatus === 'sold' ? s.soldAtIso || now : s.soldAtIso,
        warrantyExpiresAt: shouldStartWarranty
          ? computeWarrantyExpiryDate(now, s.warrantyMonths)
          : s.warrantyExpiresAt,
        updatedAtIso: now,
      };
    });
    persistSerials(next);
    notify('success', 'Status Updated', `Unit status changed to ${nextStatus.replace('_', ' ')}.`);
  };

  const handleCreateWarrantyClaim = (e: React.FormEvent) => {
    e.preventDefault();
    const unit = serials.find((s) => s.serialId === claimSerialId);
    if (!unit || !claimIssue.trim()) {
      notify('error', 'Missing Claim Details', 'Select a serial/IMEI unit and describe the issue.');
      return;
    }
    const now = new Date().toISOString();
    const claim: WarrantyClaim = {
      claimId: `clm_${Date.now().toString(36)}`,
      organizationId: orgId,
      serialId: unit.serialId,
      serialNumber: unit.serialNumber,
      productName: unit.productName,
      customerName: claimCustomer.trim() || unit.customerName || 'Walk-in Customer',
      issueDescription: claimIssue.trim(),
      status: 'open',
      createdAtIso: now,
      updatedAtIso: now,
    };
    persistClaims([claim, ...claims]);
    handleUpdateSerialStatus(unit.serialId, 'warranty_repair');
    setClaimIssue('');
    setClaimCustomer('');
    notify('success', 'Warranty Claim Opened', `Claim logged for ${unit.serialNumber}.`);
  };

  const filteredVariants = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return variants;
    return variants.filter(
      (v) =>
        v.productName.toLowerCase().includes(q) ||
        v.sku.toLowerCase().includes(q) ||
        Object.values(v.attributes).some((val) => val.toLowerCase().includes(q))
    );
  }, [variants, search]);

  const filteredSerials = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return serials;
    return serials.filter(
      (s) =>
        s.serialNumber.toLowerCase().includes(q) ||
        s.productName.toLowerCase().includes(q) ||
        (s.imei2 || '').toLowerCase().includes(q)
    );
  }, [serials, search]);

  const expiringSoonCount = serials.filter((s) => {
    const days = getWarrantyRemainingDays(s.warrantyExpiresAt);
    return days !== null && days >= 0 && days <= 30;
  }).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Variants, Add-ons & Serials"
        subtitle="Manage sizes, colors, add-ons, and warranty serial numbers."
        breadcrumb="Catalog & Stock / Extensions"
        icon={<Layers className="w-5 h-5" />}
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard title="Product Variants" value={variants.length} icon={<Layers className="w-4 h-4" />} iconTone="teal" />
        <KpiCard title="Modifier Groups" value={modifiers.length} icon={<SlidersHorizontal className="w-4 h-4" />} iconTone="blue" />
        <KpiCard title="Tracked Serials / IMEI" value={serials.length} icon={<Cpu className="w-4 h-4" />} iconTone="indigo" />
        <KpiCard title="Warranties ≤ 30 Days" value={expiringSoonCount} icon={<ShieldCheck className="w-4 h-4" />} iconTone={expiringSoonCount > 0 ? 'warning' : 'success'} />
      </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-2">
        <div className="flex flex-wrap gap-1">
          {[
            { id: 'variants' as const, label: 'Variants', icon: Layers },
            { id: 'modifiers' as const, label: 'Add-ons', icon: SlidersHorizontal },
            { id: 'serials' as const, label: 'Serials & Warranty', icon: ShieldCheck },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  tab === t.id
                    ? 'bg-[#2563EB] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter SKU, serial, product..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          />
        </div>
      </div>

      {tab === 'variants' && (
        <div className="space-y-4">
          {canEdit && (
            <form onSubmit={handleGenerateVariants} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Add Variants</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                <select
                  required
                  value={varProductId}
                  onChange={(e) => setVarProductId(e.target.value)}
                  className="lg:col-span-2 px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100"
                >
                  <option value="">Select base product...</option>
                  {products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.name} ({p.sku || 'No SKU'})
                    </option>
                  ))}
                </select>
                <input
                  value={axis1Name}
                  onChange={(e) => setAxis1Name(e.target.value)}
                  placeholder="Axis 1 (Size)"
                  className="px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                />
                <input
                  value={axis1Values}
                  onChange={(e) => setAxis1Values(e.target.value)}
                  placeholder="S, M, L"
                  className="px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                />
                <input
                  value={axis2Name}
                  onChange={(e) => setAxis2Name(e.target.value)}
                  placeholder="Axis 2 (Color)"
                  className="px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                />
                <input
                  value={axis2Values}
                  onChange={(e) => setAxis2Values(e.target.value)}
                  placeholder="Black, Blue"
                  className="px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                  Initial stock per variant:
                  <input
                    type="number"
                    min={0}
                    value={varStockStr}
                    onChange={(e) => setVarStockStr(e.target.value)}
                    className="w-20 px-2 py-1 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                  />
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" /> Generate Combinations
                </button>
              </div>
            </form>
          )}

          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Product</th>
                    <th className="px-4 py-2.5 font-semibold">Variant SKU</th>
                    <th className="px-4 py-2.5 font-semibold">Attributes</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Price</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Stock</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {filteredVariants.map((v) => (
                    <tr key={v.variantId} className="hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-semibold text-[#0F172A] dark:text-white">{v.productName}</td>
                      <td className="px-4 py-2.5 font-mono text-[#2563EB] dark:text-blue-400">{v.sku}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {Object.entries(v.attributes).map(([k, val]) => (
                            <StatusBadge key={k} tone="neutral">
                              {k}: {val}
                            </StatusBadge>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">{formatMoney(v.sellingPriceMinor, sym)}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold">{v.stockQty}</td>
                      <td className="px-4 py-2.5 text-right">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => persistVariants(variants.filter((x) => x.variantId !== v.variantId))}
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            aria-label="Delete variant"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredVariants.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No product variants created yet. Use the matrix generator above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {filteredVariants.map((v) => (
                <div key={v.variantId} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#0F172A] dark:text-white">{v.productName}</p>
                      <p className="font-mono text-[#2563EB] dark:text-blue-400">{v.sku}</p>
                    </div>
                    <span className="font-mono font-bold">{formatMoney(v.sellingPriceMinor, sym)}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(v.attributes).map(([k, val]) => (
                        <StatusBadge key={k} tone="neutral">
                          {k}: {val}
                        </StatusBadge>
                      ))}
                    </div>
                    <span className="font-mono text-slate-600 dark:text-slate-300">Qty: {v.stockQty}</span>
                  </div>
                </div>
              ))}
              {filteredVariants.length === 0 && (
                <p className="p-6 text-center text-xs text-slate-500">No product variants yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'modifiers' && (
        <div className="space-y-4">
          {canEdit && (
            <form onSubmit={handleAddModifierGroup} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">New Add-on Group</h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <input
                  required
                  value={modName}
                  onChange={(e) => setModName(e.target.value)}
                  placeholder="Group name (e.g. Toppings, Spice Level)"
                  className="sm:col-span-2 px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                />
                <select
                  value={modMode}
                  onChange={(e) => setModMode(e.target.value as 'single' | 'multiple')}
                  className="px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                >
                  <option value="multiple">Multiple Choice (Add-ons)</option>
                  <option value="single">Single Choice (Size / Heat)</option>
                </select>
                <label className="inline-flex items-center gap-2 px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg">
                  <input
                    type="checkbox"
                    checked={modRequired}
                    onChange={(e) => setModRequired(e.target.checked)}
                    className="accent-[#2563EB]"
                  />
                  Required choice
                </label>
              </div>
              <input
                value={modOptionsText}
                onChange={(e) => setModOptionsText(e.target.value)}
                placeholder="Options as Name:Price (comma-separated)"
                className="w-full px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> Save Modifier Group
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {modifiers.map((g) => (
              <div key={g.groupId} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#0F172A] dark:text-white">{g.name}</h4>
                    <p className="text-slate-500 capitalize">
                      {g.selectionMode} select · {g.required ? 'Required' : 'Optional'}
                    </p>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => persistModifiers(modifiers.filter((x) => x.groupId !== g.groupId))}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {g.options.map((o) => (
                    <StatusBadge key={o.optionId} tone={o.priceDeltaMinor > 0 ? 'blue' : 'neutral'}>
                      {o.name} {o.priceDeltaMinor > 0 ? `+${formatMoney(o.priceDeltaMinor, sym)}` : '(Free)'}
                    </StatusBadge>
                  ))}
                </div>
              </div>
            ))}
            {modifiers.length === 0 && (
              <div className="md:col-span-2 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 text-center text-xs text-slate-500">
                No restaurant modifier groups configured yet.
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'serials' && (
        <div className="space-y-4">
          {canEdit && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <form onSubmit={handleRegisterSerial} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3 text-xs">
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Add Serial / IMEI</h3>
                <select
                  required
                  value={serProductId}
                  onChange={(e) => setSerProductId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                >
                  <option value="">Select product...</option>
                  {products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    required
                    value={serNumber}
                    onChange={(e) => setSerNumber(e.target.value)}
                    placeholder="Serial / IMEI 1 *"
                    className="px-3 py-2 font-mono uppercase border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                  />
                  <input
                    value={serImei2}
                    onChange={(e) => setSerImei2(e.target.value)}
                    placeholder="IMEI 2 (optional)"
                    className="px-3 py-2 font-mono uppercase border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                  />
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={serWarrantyMonths}
                    onChange={(e) => setSerWarrantyMonths(e.target.value)}
                    placeholder="Warranty (mo)"
                    className="px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" /> Register Unit
                </button>
              </form>

              <form onSubmit={handleCreateWarrantyClaim} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3 text-xs">
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Log Warranty Claim</h3>
                <select
                  required
                  value={claimSerialId}
                  onChange={(e) => setClaimSerialId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                >
                  <option value="">Select registered serial/IMEI...</option>
                  {serials.map((s) => (
                    <option key={s.serialId} value={s.serialId}>
                      {s.serialNumber} — {s.productName}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={claimCustomer}
                    onChange={(e) => setClaimCustomer(e.target.value)}
                    placeholder="Customer name"
                    className="px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                  />
                  <input
                    required
                    value={claimIssue}
                    onChange={(e) => setClaimIssue(e.target.value)}
                    placeholder="Issue / defect description *"
                    className="px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> Open Warranty Claim
                </button>
              </form>
            </div>
          )}

          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Serial / IMEI</th>
                    <th className="px-4 py-2.5 font-semibold">Product</th>
                    <th className="px-4 py-2.5 font-semibold">Warranty</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Update</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {filteredSerials.map((s) => {
                    const daysLeft = getWarrantyRemainingDays(s.warrantyExpiresAt);
                    return (
                      <tr key={s.serialId} className="hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A] dark:text-white">
                          {s.serialNumber}
                          {s.imei2 && <span className="block text-[10px] text-slate-500">IMEI2: {s.imei2}</span>}
                        </td>
                        <td className="px-4 py-2.5">{s.productName}</td>
                        <td className="px-4 py-2.5 font-mono">
                          {s.warrantyExpiresAt
                            ? `${s.warrantyExpiresAt} (${daysLeft !== null && daysLeft >= 0 ? `${daysLeft}d left` : 'Expired'})`
                            : `${s.warrantyMonths} mo on sale`}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusBadge tone={SERIAL_STATUS_TONE[s.status]}>
                            {s.status.replace('_', ' ')}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {canEdit && (
                            <select
                              value={s.status}
                              onChange={(e) => handleUpdateSerialStatus(s.serialId, e.target.value as SerialUnitStatus)}
                              className="px-2 py-1 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                            >
                              <option value="in_stock">In Stock</option>
                              <option value="reserved">Reserved</option>
                              <option value="sold">Sold (Start Warranty)</option>
                              <option value="returned">Returned</option>
                              <option value="warranty_repair">Warranty Repair</option>
                              <option value="scrapped">Scrapped</option>
                            </select>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredSerials.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        No serial numbers or IMEIs registered yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {filteredSerials.map((s) => (
                <div key={s.serialId} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono font-bold text-[#0F172A] dark:text-white">{s.serialNumber}</p>
                      <p className="text-slate-600 dark:text-slate-300">{s.productName}</p>
                    </div>
                    <StatusBadge tone={SERIAL_STATUS_TONE[s.status]}>{s.status.replace('_', ' ')}</StatusBadge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-slate-500">
                      {s.warrantyExpiresAt ? `Exp: ${s.warrantyExpiresAt}` : `${s.warrantyMonths} mo`}
                    </span>
                    {canEdit && (
                      <select
                        value={s.status}
                        onChange={(e) => handleUpdateSerialStatus(s.serialId, e.target.value as SerialUnitStatus)}
                        className="px-2 py-1 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                      >
                        <option value="in_stock">In Stock</option>
                        <option value="sold">Sold</option>
                        <option value="warranty_repair">Repair</option>
                        <option value="returned">Returned</option>
                      </select>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {claims.length > 0 && (
            <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Warranty Claims ({claims.length})</h3>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {claims.map((c) => (
                  <div key={c.claimId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#0F172A] dark:text-white">
                        <span className="font-mono text-[#2563EB]">{c.serialNumber}</span> — {c.productName} ({c.customerName})
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">{c.issueDescription}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge tone={c.status === 'resolved' ? 'success' : 'warning'}>{c.status}</StatusBadge>
                      {canEdit && c.status !== 'resolved' && (
                        <button
                          type="button"
                          onClick={() => {
                            persistClaims(
                              claims.map((x) =>
                                x.claimId === c.claimId
                                  ? { ...x, status: 'resolved', updatedAtIso: new Date().toISOString() }
                                  : x
                              )
                            );
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Resolve
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
