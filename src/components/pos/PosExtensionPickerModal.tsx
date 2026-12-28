import { useEffect, useMemo, useState } from 'react';
import { Check, Layers, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { formatMoney } from '../../lib/money';
import type { Product } from '../../types/pos';
import type {
  ModifierGroup,
  ProductVariant,
  SerialUnitRecord,
} from '../../types/extensions';

export interface PosExtensionSelection {
  variant?: ProductVariant;
  selectedModifiers: Array<{
    groupId: string;
    groupName: string;
    optionId: string;
    optionName: string;
    priceDeltaMinor: number;
  }>;
  selectedSerials: SerialUnitRecord[];
  finalUnitPriceMinor: number;
  finalCostPriceMinor?: number;
  labelSuffix: string;
  quantity: number;
}

interface PosExtensionPickerModalProps {
  open: boolean;
  product: Product;
  basePriceMinor: number;
  baseCostPriceMinor: number;
  currencySymbol: string;
  variants: ProductVariant[];
  modifierGroups: ModifierGroup[];
  serialUnits: SerialUnitRecord[];
  alreadyCartSerialIds?: Set<string>;
  initialVariantId?: string;
  initialSerialIds?: string[];
  onConfirm: (selection: PosExtensionSelection) => void;
  onCancel: () => void;
}

export function PosExtensionPickerModal({
  open,
  product,
  basePriceMinor,
  baseCostPriceMinor,
  currencySymbol,
  variants,
  modifierGroups,
  serialUnits,
  alreadyCartSerialIds,
  initialVariantId,
  initialSerialIds,
  onConfirm,
  onCancel,
}: PosExtensionPickerModalProps) {
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [selectedModsByGroup, setSelectedModsByGroup] = useState<Record<string, string[]>>({});
  const [selectedSerialIds, setSelectedSerialIds] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const availableSerials = useMemo(() => {
    return serialUnits.filter(
      (s) => s.status === 'in_stock' && !alreadyCartSerialIds?.has(s.serialId)
    );
  }, [serialUnits, alreadyCartSerialIds]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');

    const matchedInitialVariant = initialVariantId
      ? variants.find((v) => v.variantId === initialVariantId)
      : undefined;
    const firstActiveVariant = matchedInitialVariant || variants[0];
    setSelectedVariantId(firstActiveVariant?.variantId || '');

    const initMods: Record<string, string[]> = {};
    for (const group of modifierGroups) {
      const defaults = group.options.filter((o) => o.isDefault).map((o) => o.optionId);
      if (defaults.length > 0) {
        initMods[group.groupId] =
          group.selectionMode === 'single' ? [defaults[0]] : defaults.slice(0, group.maxSelections || defaults.length);
      } else if (group.required && group.selectionMode === 'single' && group.options[0]) {
        initMods[group.groupId] = [group.options[0].optionId];
      } else {
        initMods[group.groupId] = [];
      }
    }
    setSelectedModsByGroup(initMods);
    const validInitialSerials = (initialSerialIds || []).filter((id) =>
      serialUnits.some(
        (s) => s.serialId === id && s.status === 'in_stock' && !alreadyCartSerialIds?.has(s.serialId)
      )
    );
    setSelectedSerialIds(validInitialSerials);
  }, [open, product.productId, variants, modifierGroups, initialVariantId, initialSerialIds, serialUnits, alreadyCartSerialIds]);

  const selectedVariant = useMemo(
    () => variants.find((v) => v.variantId === selectedVariantId),
    [variants, selectedVariantId]
  );

  const selectedModifiers = useMemo(() => {
    const out: PosExtensionSelection['selectedModifiers'] = [];
    for (const group of modifierGroups) {
      const chosenIds = selectedModsByGroup[group.groupId] || [];
      for (const optionId of chosenIds) {
        const opt = group.options.find((o) => o.optionId === optionId);
        if (opt) {
          out.push({
            groupId: group.groupId,
            groupName: group.name,
            optionId: opt.optionId,
            optionName: opt.name,
            priceDeltaMinor: opt.priceDeltaMinor,
          });
        }
      }
    }
    return out;
  }, [modifierGroups, selectedModsByGroup]);

  const modifierDeltaMinor = useMemo(
    () => selectedModifiers.reduce((sum, m) => sum + m.priceDeltaMinor, 0),
    [selectedModifiers]
  );

  const unitBasePrice =
    selectedVariant && selectedVariant.sellingPriceMinor > 0
      ? selectedVariant.sellingPriceMinor
      : basePriceMinor;

  const finalUnitPriceMinor = Math.max(0, unitBasePrice + modifierDeltaMinor);
  const finalCostPriceMinor =
    selectedVariant && selectedVariant.costPriceMinor > 0
      ? selectedVariant.costPriceMinor
      : baseCostPriceMinor;

  const selectedSerials = useMemo(
    () => availableSerials.filter((s) => selectedSerialIds.includes(s.serialId)),
    [availableSerials, selectedSerialIds]
  );

  const quantity = selectedSerials.length > 0 ? selectedSerials.length : 1;

  if (!open) return null;

  const toggleModifierOption = (group: ModifierGroup, optionId: string) => {
    setErrorMsg('');
    setSelectedModsByGroup((prev) => {
      const current = prev[group.groupId] || [];
      if (group.selectionMode === 'single') {
        if (!group.required && current.includes(optionId)) {
          return { ...prev, [group.groupId]: [] };
        }
        return { ...prev, [group.groupId]: [optionId] };
      }
      if (current.includes(optionId)) {
        return { ...prev, [group.groupId]: current.filter((id) => id !== optionId) };
      }
      const maxAllowed = group.maxSelections > 0 ? group.maxSelections : group.options.length;
      if (current.length >= maxAllowed) {
        setErrorMsg(`You can select at most ${maxAllowed} option(s) for ${group.name}.`);
        return prev;
      }
      return { ...prev, [group.groupId]: [...current, optionId] };
    });
  };

  const toggleSerial = (serialId: string) => {
    setErrorMsg('');
    setSelectedSerialIds((prev) =>
      prev.includes(serialId) ? prev.filter((id) => id !== serialId) : [...prev, serialId]
    );
  };

  const handleConfirm = () => {
    if (variants.length > 0 && !selectedVariant) {
      setErrorMsg('Please select a product variant.');
      return;
    }

    for (const group of modifierGroups) {
      const chosen = selectedModsByGroup[group.groupId] || [];
      const minRequired = group.required ? Math.max(1, group.minSelections || 1) : group.minSelections || 0;
      if (chosen.length < minRequired) {
        setErrorMsg(`Select at least ${minRequired} option(s) for "${group.name}".`);
        return;
      }
      if (group.maxSelections > 0 && chosen.length > group.maxSelections) {
        setErrorMsg(`Select at most ${group.maxSelections} option(s) for "${group.name}".`);
        return;
      }
    }

    const parts: string[] = [];
    if (selectedVariant) {
      const attrSummary = Object.values(selectedVariant.attributes).filter(Boolean).join(' / ');
      if (attrSummary) parts.push(attrSummary);
    }
    if (selectedModifiers.length > 0) {
      parts.push(
        selectedModifiers
          .map((m) =>
            m.priceDeltaMinor > 0
              ? `+${m.optionName}`
              : m.optionName
          )
          .join(', ')
      );
    }
    if (selectedSerials.length > 0) {
      parts.push(`S/N: ${selectedSerials.map((s) => s.serialNumber).join(', ')}`);
    }

    onConfirm({
      variant: selectedVariant,
      selectedModifiers,
      selectedSerials,
      finalUnitPriceMinor,
      finalCostPriceMinor,
      labelSuffix: parts.join(' · ').slice(0, 240),
      quantity,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Configure ${product.name}`}
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#DCE4F0] bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[#DCE4F0] px-5 py-4 dark:border-slate-800">
          <div className="min-w-0 pr-3">
            <h2 className="truncate text-base font-bold text-[#111C2E] dark:text-slate-100">
              {product.name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Select options before adding to cart
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            aria-label="Close options picker"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {variants.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                <Layers className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>Variant</span>
                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-[#2563EB] dark:bg-blue-950/50 dark:text-blue-300">
                  Required
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {variants.map((variant) => {
                  const selected = variant.variantId === selectedVariantId;
                  const attrText = Object.entries(variant.attributes)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(' · ');
                  return (
                    <button
                      key={variant.variantId}
                      type="button"
                      onClick={() => {
                        setErrorMsg('');
                        setSelectedVariantId(variant.variantId);
                      }}
                      className={`flex items-start justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        selected
                          ? 'border-[#2563EB] bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                          : 'border-[#DCE4F0] bg-white hover:border-blue-300 dark:border-slate-700 dark:bg-slate-800/70 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate text-sm font-semibold text-[#111C2E] dark:text-slate-100">
                          {attrText || variant.sku}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          SKU: {variant.sku}
                          {typeof variant.stockQty === 'number' ? ` · ${variant.stockQty} tracked` : ''}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-sm font-bold text-[#111C2E] dark:text-slate-100">
                          {formatMoney(
                            variant.sellingPriceMinor > 0 ? variant.sellingPriceMinor : basePriceMinor,
                            currencySymbol
                          )}
                        </div>
                        {selected && (
                          <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#2563EB] dark:text-blue-400">
                            <Check className="h-3 w-3" /> Selected
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {modifierGroups.map((group) => {
            const chosen = selectedModsByGroup[group.groupId] || [];
            return (
              <section key={group.groupId} className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>{group.name}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium normal-case text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {group.selectionMode === 'single' ? 'Choose 1' : `Up to ${group.maxSelections || group.options.length}`}
                  </span>
                  {group.required && (
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                      Required
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {group.options.map((opt) => {
                    const isChecked = chosen.includes(opt.optionId);
                    return (
                      <button
                        key={opt.optionId}
                        type="button"
                        onClick={() => toggleModifierOption(group, opt.optionId)}
                        className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
                          isChecked
                            ? 'border-[#2563EB] bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                            : 'border-[#DCE4F0] bg-white hover:border-blue-300 dark:border-slate-700 dark:bg-slate-800/70 dark:hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center border ${
                              group.selectionMode === 'single' ? 'rounded-full' : 'rounded'
                            } ${
                              isChecked
                                ? 'border-[#2563EB] bg-[#2563EB] text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {isChecked && <Check className="h-3 w-3" />}
                          </span>
                          <span className="truncate text-sm font-medium text-[#111C2E] dark:text-slate-100">
                            {opt.name}
                          </span>
                        </div>
                        <span className="ml-2 shrink-0 text-xs font-semibold text-slate-600 dark:text-slate-300">
                          {opt.priceDeltaMinor > 0
                            ? `+${formatMoney(opt.priceDeltaMinor, currencySymbol)}`
                            : opt.priceDeltaMinor < 0
                              ? formatMoney(opt.priceDeltaMinor, currencySymbol)
                              : 'Free'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {availableSerials.length > 0 && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>Serial / IMEI Units</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium normal-case text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {availableSerials.length} in stock
                  </span>
                </div>
                {selectedSerialIds.length > 0 && (
                  <span className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400">
                    {selectedSerialIds.length} selected (qty = {selectedSerialIds.length})
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Optional: pick specific serial/IMEI units to auto-mark them sold with warranty dates at checkout.
              </p>
              <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-[#DCE4F0] p-2 dark:border-slate-700">
                {availableSerials.map((unit) => {
                  const isChecked = selectedSerialIds.includes(unit.serialId);
                  return (
                    <button
                      key={unit.serialId}
                      type="button"
                      onClick={() => toggleSerial(unit.serialId)}
                      className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors ${
                        isChecked
                          ? 'border-[#2563EB] bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                          : 'border-transparent bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            isChecked
                              ? 'border-[#2563EB] bg-[#2563EB] text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {isChecked && <Check className="h-3 w-3" />}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-mono text-xs font-semibold text-[#111C2E] dark:text-slate-100">
                            {unit.serialNumber}
                          </div>
                          {unit.imei2 && (
                            <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                              IMEI 2: {unit.imei2}
                            </div>
                          )}
                        </div>
                      </div>
                      <span className="ml-2 shrink-0 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {unit.warrantyMonths > 0 ? `${unit.warrantyMonths} mo warranty` : 'No warranty'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-[#DCE4F0] bg-slate-50/80 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {quantity > 1 ? `Line Total (${quantity} units)` : 'Unit Price'}
            </div>
            <div className="text-lg font-extrabold text-[#111C2E] dark:text-slate-100">
              {formatMoney(finalUnitPriceMinor * quantity, currencySymbol)}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-[#DCE4F0] bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="rounded-xl bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700"
            >
              Add to Order{quantity > 1 ? ` (${quantity})` : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
