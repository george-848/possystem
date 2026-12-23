import React, { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  ChevronDown,
  ChevronUp,
  CreditCard,
  FileSpreadsheet,
  Gift,
  MapPin,
  Minus,
  PauseCircle,
  Percent,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Table2,
  Tag,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  calculateLineAmounts,
  formatMoney,
  formatTaxDisplayValue,
  fromMinorUnits,
  resolveProductTaxCategory,
} from '../../lib/money';
import {
  getSellableUnitsForProduct,
  normalizeProduct,
  roundStockQty,
} from '../../lib/inventoryEngineMath';
import { getEarliestBatchHint } from '../../lib/batchFefo';
import type { DiningTable } from '../../types/extensions';
import type {
  BranchInventory,
  Customer,
  GiftCard,
  InventoryLocation,
  Product,
  PromoCode,
  RestaurantOrderType,
  StockBatch,
  TaxCategory,
} from '../../types/pos';

export interface PosCartLine {
  lineKey: string;
  product: Product;
  locationId?: string;
  locationName?: string;
  unitCode: string;
  unitName: string;
  conversionFactor: number;
  minSellQty: number;
  quantity: number;
  unitPriceMinor: number;
  costPriceMinor: number;
  discountMinor: number;
  availableStock: number;
  trackStock: boolean;
  itemNote?: string;
}

export interface PosCartPanelProps {
  mobileTab: 'catalog' | 'cart';
  activeBranchCode?: string;
  activeBranchId: string;
  currencySymbol: string;
  priceTier: 'retail' | 'wholesale';
  wholesalePlanEnabled: boolean;
  canSwitchWholesale: boolean;
  onSelectPriceTier: (tier: 'retail' | 'wholesale') => void;
  cart: PosCartLine[];
  setCart: React.Dispatch<React.SetStateAction<PosCartLine[]>>;
  totalCartItems: number;
  confirmClearCart: boolean;
  setConfirmClearCart: (v: boolean) => void;
  onClearCartConfirmed: () => void;
  onOpenHoldModal: () => void;
  activeQuotationNumber: string | null;
  onUnlinkQuotation: () => void;
  customers: Customer[];
  selectedCustomerId: string;
  setSelectedCustomerId: (id: string) => void;
  selectedCustomer?: Customer | null;
  canCreateCustomers: boolean;
  onOpenNewCustomer: () => void;
  availableLoyaltyPoints: number;
  availableStoreCreditMinor: number;
  customerPrevCreditBalanceMinor: number;
  customerCreditLimitMinor: number;
  inventoryByProduct: Map<string, BranchInventory>;
  stockBatches: StockBatch[];
  defaultTaxCategory: TaxCategory;
  defaultTaxRateBps: number;
  taxIncludedInPrice: boolean;
  taxLabel?: string;
  taxDisplayMode?: any;
  highlightedProductId: string | null;
  branchLocations: InventoryLocation[];
  activeSellingLocation: InventoryLocation | null;
  isAllLocationsMode: boolean;
  canOverrideLocation: boolean;
  getProductLocationOptions: (productId: string) => Array<{
    location: InventoryLocation;
    inv?: BranchInventory;
    availQty: number;
  }>;
  isAllowNegativeForLocation: (locationId: string) => boolean;
  changeCartLineLocation: (lineKey: string, locationId: string) => void;
  changeCartLineUnit: (lineKey: string, unitCode: string) => void;
  updateCartQty: (lineKey: string, delta: number) => void;
  setCartLineQty: (lineKey: string, value: string) => void;
  canApplyDiscounts: boolean;
  updateLineDiscount: (lineKey: string, value: string) => void;
  restaurantOrderDetailsActive: boolean;
  orderType: RestaurantOrderType;
  setOrderType: (v: RestaurantOrderType) => void;
  tableNumber: string;
  setTableNumber: (v: string) => void;
  branchDiningTables: DiningTable[];
  orderNote: string;
  setOrderNote: (v: string) => void;
  orderDiscountInput: string;
  setOrderDiscountInput: (v: string) => void;
  maxDiscountPct: number;
  configuredMaxDiscountPct: number;
  maxOrderDiscountMinor: number;
  discountOverrideGranted: boolean;
  canBypassLimitsDirectly: boolean;
  hasSupervisorPin: boolean;
  onDirectDiscountBypass: () => void;
  onRequestDiscountPin: () => void;
  applyOrderDiscountPct: (pct: number) => void;
  loyaltyCreditPlanEnabled: boolean;
  loyaltyPointValueMinor: number;
  loyaltyEarnRateBps: number;
  loyaltyPointsInput: string;
  setLoyaltyPointsInput: (v: string) => void;
  storeCreditInput: string;
  setStoreCreditInput: (v: string) => void;
  netAfterLoyaltyMinor: number;
  promoCodeInput: string;
  setPromoCodeInput: (v: string) => void;
  appliedPromo: PromoCode | null;
  promoValidating: boolean;
  promoEval: { valid: boolean; reason?: string } | null;
  onApplyPromo: () => void;
  onRemovePromo: () => void;
  giftCardInput: string;
  setGiftCardInput: (v: string) => void;
  appliedGiftCard: GiftCard | null;
  giftCardValidating: boolean;
  onApplyGiftCard: () => void;
  onRemoveGiftCard: () => void;
  totals: {
    subtotalMinor: number;
    discountMinor: number;
    taxMinor: number;
    totalMinor: number;
  };
  appliedPromoDiscountMinor: number;
  loyaltyDiscountMinor: number;
  reqLoyaltyPoints: number;
  appliedStoreCreditMinor: number;
  appliedGiftCardMinor: number;
  netPayableDueMinor: number;
  quickCashSuggestionsMinor: number[];
  isOperational: boolean;
  blockingReason?: string | null;
  onQuickCash: (amtMinor: number) => void;
  onOpenPayment: () => void;
}

export const PosCartPanel = memo(function PosCartPanel({
  mobileTab,
  activeBranchCode,
  activeBranchId,
  currencySymbol: sym,
  priceTier,
  wholesalePlanEnabled,
  canSwitchWholesale,
  onSelectPriceTier,
  cart,
  setCart,
  totalCartItems,
  confirmClearCart,
  setConfirmClearCart,
  onClearCartConfirmed,
  onOpenHoldModal,
  activeQuotationNumber,
  onUnlinkQuotation,
  customers,
  selectedCustomerId,
  setSelectedCustomerId,
  selectedCustomer,
  canCreateCustomers,
  onOpenNewCustomer,
  availableLoyaltyPoints,
  availableStoreCreditMinor,
  customerPrevCreditBalanceMinor,
  customerCreditLimitMinor,
  inventoryByProduct,
  stockBatches,
  defaultTaxCategory,
  defaultTaxRateBps,
  taxIncludedInPrice,
  taxLabel,
  taxDisplayMode,
  highlightedProductId,
  branchLocations,
  activeSellingLocation,
  isAllLocationsMode,
  canOverrideLocation,
  getProductLocationOptions,
  isAllowNegativeForLocation,
  changeCartLineLocation,
  changeCartLineUnit,
  updateCartQty,
  setCartLineQty,
  canApplyDiscounts,
  updateLineDiscount,
  restaurantOrderDetailsActive,
  orderType,
  setOrderType,
  tableNumber,
  setTableNumber,
  branchDiningTables,
  orderNote,
  setOrderNote,
  orderDiscountInput,
  setOrderDiscountInput,
  maxDiscountPct,
  configuredMaxDiscountPct,
  maxOrderDiscountMinor,
  discountOverrideGranted,
  canBypassLimitsDirectly,
  hasSupervisorPin,
  onDirectDiscountBypass,
  onRequestDiscountPin,
  applyOrderDiscountPct,
  loyaltyCreditPlanEnabled,
  loyaltyPointValueMinor,
  loyaltyEarnRateBps,
  loyaltyPointsInput,
  setLoyaltyPointsInput,
  storeCreditInput,
  setStoreCreditInput,
  netAfterLoyaltyMinor,
  promoCodeInput,
  setPromoCodeInput,
  appliedPromo,
  promoValidating,
  promoEval,
  onApplyPromo,
  onRemovePromo,
  giftCardInput,
  setGiftCardInput,
  appliedGiftCard,
  giftCardValidating,
  onApplyGiftCard,
  onRemoveGiftCard,
  totals,
  appliedPromoDiscountMinor,
  loyaltyDiscountMinor,
  reqLoyaltyPoints,
  appliedStoreCreditMinor,
  appliedGiftCardMinor,
  netPayableDueMinor,
  quickCashSuggestionsMinor,
  isOperational,
  blockingReason,
  onQuickCash,
  onOpenPayment,
}: PosCartPanelProps) {
  const [showExtras, setShowExtras] = useState(false);
  const hasActiveExtras = Boolean(
    appliedPromo || appliedGiftCard || promoCodeInput || giftCardInput || orderNote
  );
  const extrasOpen = showExtras || hasActiveExtras;

  return (
    <div
      className={`lg:col-span-5 xl:col-span-4 api-glass-card overflow-hidden flex flex-col lg:sticky lg:top-20 ${
        mobileTab === 'catalog' ? 'hidden lg:flex' : 'flex'
      }`}
    >
      <div className="px-4 py-3 bg-[#172033] text-white flex items-center justify-between gap-2">
        <div className="group flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-[#2563EB] text-white flex items-center justify-center">
            <ShoppingCart className="w-4 h-4 enterprise-swing" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-white">
              Current Order
              {cart.length > 0 && (
                <span className="ml-1.5 text-xs font-mono tabular-nums text-blue-200">
                  ({totalCartItems})
                </span>
              )}
            </h2>
            <p className="text-[11px] text-slate-300">
              {activeBranchCode || 'POS'} · {priceTier === 'wholesale' ? 'Wholesale' : 'Retail'}
            </p>
          </div>
        </div>
        {cart.length > 0 && (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenHoldModal}
              className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap"
              title="Park this order to resume later (F4)"
            >
              <PauseCircle className="w-3.5 h-3.5" />
              Hold
            </button>
            {confirmClearCart ? (
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClearCartConfirmed}
                  className="px-2 py-0.5 rounded bg-[#DC2626] hover:bg-red-700 text-white text-[11px] font-semibold whitespace-nowrap"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearCart(false)}
                  className="text-[11px] font-medium text-slate-300 hover:text-white whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearCart(true)}
                className="text-xs font-medium text-red-300 hover:text-red-200 whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {activeQuotationNumber && (
        <div className="px-4 py-2 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-800 flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#1D4ED8] dark:text-blue-200">
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Converting Quotation {activeQuotationNumber}
          </span>
          <button
            type="button"
            onClick={onUnlinkQuotation}
            className="text-[11px] font-semibold text-slate-600 hover:text-[#DC2626] dark:text-slate-300"
          >
            Unlink
          </button>
        </div>
      )}

      {/* Customer Selection & Price Tier */}
      <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800 space-y-2.5 bg-[#F8FAFC] dark:bg-slate-900/40">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#64748B] dark:text-slate-400">
            Price Tier
            {!wholesalePlanEnabled && <span className="ml-1 text-[10px]">(Business+)</span>}
          </span>
          <div className="inline-flex rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
            {(['retail', 'wholesale'] as const).map((tier) => {
              const lockedByPlan = tier === 'wholesale' && !wholesalePlanEnabled;
              return (
                <button
                  key={tier}
                  type="button"
                  disabled={lockedByPlan}
                  title={
                    lockedByPlan
                      ? 'Wholesale pricing tier requires the Business plan or higher'
                      : tier === 'wholesale' &&
                          !canSwitchWholesale &&
                          selectedCustomer?.priceTier !== 'wholesale'
                        ? 'Requires Wholesale permission or Supervisor PIN'
                        : undefined
                  }
                  onClick={() => onSelectPriceTier(tier)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md capitalize transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                    priceTier === tier
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#64748B] dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                  }`}
                >
                  {tier}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Select Customer"
            value={selectedCustomerId}
            onChange={(e) => setSelectedCustomerId(e.target.value)}
            className="flex-1 h-9 px-2.5 text-xs font-medium bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="">Walk-in Customer (Anonymous)</option>
            {customers.map((c) => (
              <option key={c.customerId} value={c.customerId}>
                {c.fullName} {c.phone ? `(${c.phone})` : ''}
              </option>
            ))}
          </select>
          {canCreateCustomers && (
            <button
              type="button"
              onClick={onOpenNewCustomer}
              className="api-pill-btn h-9 w-9 p-0 text-[#2563EB] dark:text-blue-400 shrink-0"
              title="Register New Customer"
            >
              <UserPlus className="w-4 h-4" />
            </button>
          )}
        </div>
        {selectedCustomer && (
          <div className="text-[11px] px-3 py-2 rounded-lg bg-white dark:bg-slate-800/80 border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-200 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B] dark:text-slate-300">
                {selectedCustomer.phone || 'No phone'} ·{' '}
                <span className="font-mono tabular-nums">{selectedCustomer.transactionCount}</span>{' '}
                visits
              </span>
              <span className="font-mono tabular-nums font-semibold text-[#16A34A] dark:text-emerald-400">
                Lifetime: {formatMoney(selectedCustomer.totalPurchasesMinor, sym)}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0] dark:border-slate-700 font-mono tabular-nums">
              <span className="text-amber-700 dark:text-amber-300 font-semibold">
                Pts: {availableLoyaltyPoints}
              </span>
              <span className="text-[#2563EB] dark:text-blue-300 font-semibold">
                Credit: {formatMoney(availableStoreCreditMinor, sym)}
              </span>
              {(customerPrevCreditBalanceMinor > 0 || customerCreditLimitMinor > 0) && (
                <span className="text-[#DC2626] dark:text-red-400 font-semibold">
                  Owing: {formatMoney(customerPrevCreditBalanceMinor, sym)} /{' '}
                  {formatMoney(customerCreditLimitMinor, sym)}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Cart Items */}
      <div className="p-4 space-y-3 max-h-[340px] overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
        {cart.map((line) => {
          const norm = normalizeProduct(line.product);
          const inv = inventoryByProduct.get(line.product.productId);
          const sellableUnits = getSellableUnitsForProduct(
            line.product,
            activeBranchId,
            inv || null
          );
          const lineCalc = calculateLineAmounts(
            {
              unitPriceMinor: line.unitPriceMinor,
              costPriceMinor: line.costPriceMinor,
              quantity: line.quantity,
              discountMinor: line.discountMinor,
              taxCategory: resolveProductTaxCategory(line.product, defaultTaxCategory),
            },
            defaultTaxRateBps,
            taxIncludedInPrice
          );
          const isHighlighted = highlightedProductId === line.lineKey;
          const totalBaseDeducted = roundStockQty(line.quantity * line.conversionFactor, 4);
          const lineFefoHint = line.product.trackExpiryBatch
            ? getEarliestBatchHint(stockBatches, activeBranchId, line.product.productId)
            : null;
          return (
            <div
              key={line.lineKey}
              className={`pt-3 first:pt-0 space-y-2 transition-colors rounded-lg ${
                isHighlighted ? 'bg-emerald-50 dark:bg-emerald-950/50 px-2 py-2 -mx-2' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-[#172033] dark:text-slate-100 truncate">
                    {line.product.name}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                    <span className="text-[11px] font-mono text-[#64748B] dark:text-slate-400">
                      {formatMoney(line.unitPriceMinor, sym)}/{line.unitCode}
                    </span>
                    {line.conversionFactor > 1 && (
                      <span className="text-[10px] font-mono text-[#0D9488] dark:text-teal-400 font-semibold">
                        · Deducts {totalBaseDeducted} {norm.baseUnit}
                      </span>
                    )}
                    {lineFefoHint && (
                      <span className="text-[10px] font-mono text-[#0D9488] dark:text-teal-400">
                        · FEFO: {lineFefoHint.batchNumber} ({lineFefoHint.expiryDate})
                      </span>
                    )}
                    {(() => {
                      if (!line.locationId) return null;
                      const locOpts = norm.trackInventory
                        ? getProductLocationOptions(line.product.productId)
                        : branchLocations.map((loc) => ({
                            location: loc,
                            inv: undefined,
                            availQty: 0,
                          }));
                      const canSwitchLineLoc =
                        canOverrideLocation && branchLocations.length > 1 && locOpts.length > 1;
                      if (isAllLocationsMode && canSwitchLineLoc) {
                        return (
                          <select
                            aria-label={`Selling location for ${line.product.name}`}
                            value={line.locationId}
                            onChange={(e) => changeCartLineLocation(line.lineKey, e.target.value)}
                            className="px-1.5 py-0.5 text-[10px] font-semibold bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded text-teal-800 dark:text-teal-200 focus:outline-none focus:border-[#0D9488]"
                          >
                            {locOpts.map((opt) => (
                              <option
                                key={opt.location.locationId}
                                value={opt.location.locationId}
                                disabled={
                                  norm.trackInventory &&
                                  !isAllowNegativeForLocation(opt.location.locationId) &&
                                  opt.availQty <= 0
                                }
                              >
                                {opt.location.name}
                                {norm.trackInventory ? ` (${opt.availQty})` : ''}
                              </option>
                            ))}
                          </select>
                        );
                      }
                      if (
                        isAllLocationsMode ||
                        (activeSellingLocation &&
                          line.locationId !== activeSellingLocation.locationId)
                      ) {
                        return (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300">
                            <MapPin className="w-2.5 h-2.5" />
                            {line.locationName || line.locationId}
                          </span>
                        );
                      }
                      return null;
                    })()}
                  </div>
                </div>
                {sellableUnits.length > 1 && (
                  <select
                    aria-label={`Selling unit for ${line.product.name}`}
                    value={line.unitCode}
                    onChange={(e) => changeCartLineUnit(line.lineKey, e.target.value)}
                    className="px-2 py-1 text-[11px] font-mono font-semibold bg-[#F5F7FB] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded-md text-[#172033] dark:text-slate-100 shrink-0 focus:outline-none focus:border-[#2563EB]"
                  >
                    {sellableUnits.map((u) => (
                      <option key={u.unitCode} value={u.unitCode}>
                        {u.unitCode} ({u.conversionFactor}×)
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setCart((prev) => prev.filter((x) => x.lineKey !== line.lineKey))
                  }
                  className="text-[#64748B] hover:text-[#DC2626] dark:text-slate-400 dark:hover:text-red-400 p-1 shrink-0"
                  aria-label={`Remove ${line.product.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center border border-[#E2E8F0] dark:border-slate-700 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() => updateCartQty(line.lineKey, norm.allowDecimalQty ? -0.5 : -1)}
                    className="p-1.5 text-[#172033] dark:text-slate-200 hover:bg-[#F5F7FB] dark:hover:bg-slate-800"
                    aria-label={`Decrease quantity for ${line.product.name}`}
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <input
                    type="number"
                    step={norm.allowDecimalQty ? '0.01' : '1'}
                    min={norm.allowDecimalQty ? '0.01' : String(line.minSellQty || 1)}
                    aria-label={`Quantity for ${line.product.name}`}
                    value={line.quantity}
                    onChange={(e) => setCartLineQty(line.lineKey, e.target.value)}
                    className="w-14 text-center text-xs font-mono tabular-nums font-semibold py-1 bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 border-x border-[#E2E8F0] dark:border-slate-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => updateCartQty(line.lineKey, norm.allowDecimalQty ? 0.5 : 1)}
                    className="p-1.5 text-[#172033] dark:text-slate-200 hover:bg-[#F5F7FB] dark:hover:bg-slate-800"
                    aria-label={`Increase quantity for ${line.product.name}`}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>

                {canApplyDiscounts && (
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                      Disc:
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={fromMinorUnits(line.discountMinor) || ''}
                      onChange={(e) => updateLineDiscount(line.lineKey, e.target.value)}
                      placeholder="0.00"
                      className="w-16 px-1.5 py-1 text-right text-xs font-mono bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-md"
                    />
                  </div>
                )}

                <span className="text-xs font-bold font-mono tabular-nums text-[#172033] dark:text-slate-100">
                  {formatMoney(lineCalc.lineTotalMinor, sym)}
                </span>
              </div>
              {restaurantOrderDetailsActive && (
                <input
                  type="text"
                  value={line.itemNote || ''}
                  onChange={(e) => {
                    const val = e.target.value.slice(0, 240);
                    setCart((prev) =>
                      prev.map((item) =>
                        item.lineKey === line.lineKey ? { ...item, itemNote: val } : item
                      )
                    );
                  }}
                  placeholder="Kitchen/bar note (e.g. no pepper, extra ice)..."
                  maxLength={240}
                  className="w-full px-2.5 py-1 text-[11px] bg-amber-50/60 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/50 rounded-md text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-amber-500"
                />
              )}
            </div>
          );
        })}

        {cart.length === 0 && (
          <div className="py-10 text-center text-xs font-medium text-[#64748B] dark:text-slate-400">
            Scan a barcode or tap products to add them to the order.
          </div>
        )}
      </div>

      {/* Totals & Checkout */}
      <div className="p-4 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/50 space-y-2.5">
        {cart.length > 0 && restaurantOrderDetailsActive && (
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5 shrink-0">
              {(
                [
                  { value: 'dine_in', label: 'Dine-In' },
                  { value: 'takeaway', label: 'Takeaway' },
                  { value: 'delivery', label: 'Delivery' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setOrderType(opt.value)}
                  className={`px-2 py-1 text-[10px] font-semibold rounded-md transition-colors ${
                    orderType === opt.value
                      ? 'bg-amber-500 text-white'
                      : 'text-[#64748B] dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {orderType === 'dine_in' && (
              <div className="flex items-center gap-1 flex-1 min-w-[100px]">
                <input
                  type="text"
                  list="pos-configured-dining-tables"
                  value={tableNumber}
                  onChange={(e) => setTableNumber(e.target.value.slice(0, 40))}
                  placeholder={branchDiningTables.length > 0 ? 'Select or type table' : 'Table #'}
                  maxLength={40}
                  className="flex-1 min-w-[70px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-amber-500"
                />
                {branchDiningTables.length > 0 && (
                  <datalist id="pos-configured-dining-tables">
                    {branchDiningTables.map((t) => (
                      <option
                        key={t.tableId}
                        value={t.tableNumber}
                        label={`${t.zone} · ${t.capacity} seats · ${t.status.replace('_', ' ')}`}
                      />
                    ))}
                  </datalist>
                )}
                <Link
                  to="/table-map"
                  title="Open Table Map & Tips"
                  className="p-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 shrink-0"
                >
                  <Table2 className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}
          </div>
        )}

        {canApplyDiscounts && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="text-[#64748B] dark:text-slate-300 font-medium flex items-center gap-1">
                <Percent className="w-3 h-3 text-[#F59E0B]" />
                Order Discount ({sym})
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={orderDiscountInput}
                onChange={(e) => setOrderDiscountInput(e.target.value)}
                className="w-24 px-2 py-1 text-right font-mono bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-md"
              />
            </div>
            {cart.length > 0 && (
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-medium text-[#64748B] dark:text-slate-400">
                    Max {maxDiscountPct}% ({formatMoney(maxOrderDiscountMinor, sym)})
                  </span>
                  {!discountOverrideGranted && canBypassLimitsDirectly && (
                    <button
                      type="button"
                      onClick={onDirectDiscountBypass}
                      className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                    >
                      <ShieldCheck className="w-3 h-3" />
                      Bypass Cap
                    </button>
                  )}
                  {!discountOverrideGranted && !canBypassLimitsDirectly && hasSupervisorPin && (
                    <button
                      type="button"
                      onClick={onRequestDiscountPin}
                      title={`Current cap is ${configuredMaxDiscountPct}%`}
                      className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                    >
                      <ShieldCheck className="w-3 h-3" />
                      Override
                    </button>
                  )}
                  {discountOverrideGranted && (
                    <span className="text-[10px] font-semibold text-[#16A34A] dark:text-emerald-400">
                      Override Active
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {[0, 5, 10]
                    .filter((pct) => pct <= maxDiscountPct)
                    .map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => applyOrderDiscountPct(pct)}
                        className="px-2 py-0.5 text-[10px] font-mono font-medium rounded border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-[#172033] dark:text-slate-200 transition-colors"
                      >
                        {pct === 0 ? 'Clear' : `${pct}%`}
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}

        {selectedCustomer &&
          cart.length > 0 &&
          ((loyaltyCreditPlanEnabled && availableLoyaltyPoints > 0 && loyaltyPointValueMinor > 0) ||
            availableStoreCreditMinor > 0) && (
            <div className="space-y-1.5 pt-1.5 border-t border-[#E2E8F0] dark:border-slate-800">
              {loyaltyCreditPlanEnabled &&
                availableLoyaltyPoints > 0 &&
                loyaltyPointValueMinor > 0 && (
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="text-[#64748B] dark:text-slate-300 flex items-center gap-1 font-medium">
                      <Award className="w-3 h-3 text-[#F59E0B]" />
                      Redeem Pts ({availableLoyaltyPoints} avail)
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={availableLoyaltyPoints}
                        value={loyaltyPointsInput}
                        onChange={(e) => setLoyaltyPointsInput(e.target.value)}
                        className="w-20 px-2 py-1 text-right font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-md focus:outline-none focus:border-[#2563EB]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setLoyaltyPointsInput(
                            String(
                              Math.min(
                                availableLoyaltyPoints,
                                Math.ceil(totals.totalMinor / loyaltyPointValueMinor)
                              )
                            )
                          )
                        }
                        className="px-2 py-1 text-[10px] font-semibold rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#2563EB] dark:text-blue-400 hover:border-[#2563EB]"
                      >
                        Max
                      </button>
                    </div>
                  </div>
                )}
              {availableStoreCreditMinor > 0 && (
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-[#64748B] dark:text-slate-300 flex items-center gap-1 font-medium">
                    <Gift className="w-3 h-3 text-[#2563EB]" />
                    Store Credit ({formatMoney(availableStoreCreditMinor, sym)})
                  </span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={storeCreditInput}
                      onChange={(e) => setStoreCreditInput(e.target.value)}
                      className="w-20 px-2 py-1 text-right font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-md focus:outline-none focus:border-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setStoreCreditInput(
                          fromMinorUnits(
                            Math.min(availableStoreCreditMinor, netAfterLoyaltyMinor)
                          ).toFixed(2)
                        )
                      }
                      className="px-2 py-1 text-[10px] font-semibold rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#2563EB] dark:text-blue-400 hover:border-[#2563EB]"
                    >
                      Max
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

        {cart.length > 0 && (
          <div className="pt-1 border-t border-[#E2E8F0] dark:border-slate-800 space-y-1.5">
            <button
              type="button"
              onClick={() => setShowExtras((prev) => !prev)}
              className="w-full flex items-center justify-between text-[11px] font-semibold text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white transition-colors"
            >
              <span className="inline-flex items-center gap-1">
                <Tag className="w-3 h-3 text-[#0D9488]" />
                Order note, promo code &amp; gift card
              </span>
              {extrasOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            {extrasOpen && (
              <div className="space-y-1.5 pt-0.5">
                <input
                  type="text"
                  value={orderNote}
                  onChange={(e) => setOrderNote(e.target.value)}
                  placeholder={
                    restaurantOrderDetailsActive
                      ? 'Order note for kitchen/bar (e.g. serve together)...'
                      : 'Optional order note (e.g. packaging / hold ref)...'
                  }
                  maxLength={120}
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
                <div className="flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-[#0D9488] shrink-0" />
                  <input
                    type="text"
                    value={promoCodeInput}
                    onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                    placeholder="Promo voucher code..."
                    className="flex-1 min-w-0 px-2.5 py-1 text-xs font-mono uppercase bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-md text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                  {appliedPromo ? (
                    <button
                      type="button"
                      onClick={onRemovePromo}
                      className="px-2 py-1 text-[11px] font-semibold rounded-md border border-rose-200 dark:border-rose-800 text-[#DC2626] dark:text-red-400"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={promoValidating || !promoCodeInput.trim()}
                      onClick={onApplyPromo}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#0D9488] hover:bg-[#0F766E] text-white disabled:opacity-50"
                    >
                      {promoValidating ? '...' : 'Apply'}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Gift className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                  <input
                    type="text"
                    value={giftCardInput}
                    onChange={(e) => setGiftCardInput(e.target.value.toUpperCase())}
                    placeholder="Gift card code..."
                    className="flex-1 min-w-0 px-2.5 py-1 text-xs font-mono uppercase bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-md text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                  {appliedGiftCard ? (
                    <button
                      type="button"
                      onClick={onRemoveGiftCard}
                      className="px-2 py-1 text-[11px] font-semibold rounded-md border border-rose-200 dark:border-rose-800 text-[#DC2626] dark:text-red-400"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={giftCardValidating || !giftCardInput.trim()}
                      onClick={onApplyGiftCard}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white disabled:opacity-50"
                    >
                      {giftCardValidating ? '...' : 'Redeem'}
                    </button>
                  )}
                </div>
                {appliedPromo && promoEval && !promoEval.valid && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    {promoEval.reason}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-between text-xs text-[#64748B] dark:text-slate-300 font-medium">
          <span>Subtotal</span>
          <span className="font-mono tabular-nums text-[#172033] dark:text-white">
            {formatMoney(totals.subtotalMinor, sym)}
          </span>
        </div>
        <div className="flex justify-between text-xs text-[#64748B] dark:text-slate-300 font-medium">
          <span>Discounts</span>
          <span className="font-mono tabular-nums">
            -{formatMoney(Math.max(0, totals.discountMinor - appliedPromoDiscountMinor), sym)}
          </span>
        </div>
        {appliedPromoDiscountMinor > 0 && (
          <div className="flex justify-between text-xs text-[#0D9488] dark:text-teal-400 font-medium">
            <span>Promo ({appliedPromo?.code})</span>
            <span className="font-mono tabular-nums">
              -{formatMoney(appliedPromoDiscountMinor, sym)}
            </span>
          </div>
        )}
        {loyaltyDiscountMinor > 0 && (
          <div className="flex justify-between text-xs text-amber-700 dark:text-amber-300 font-medium">
            <span>Loyalty Discount ({reqLoyaltyPoints} pts)</span>
            <span className="font-mono tabular-nums">
              -{formatMoney(loyaltyDiscountMinor, sym)}
            </span>
          </div>
        )}
        {appliedStoreCreditMinor > 0 && (
          <div className="flex justify-between text-xs text-[#2563EB] dark:text-blue-300 font-medium">
            <span>Store Credit Applied</span>
            <span className="font-mono tabular-nums">
              -{formatMoney(appliedStoreCreditMinor, sym)}
            </span>
          </div>
        )}
        {appliedGiftCardMinor > 0 && (
          <div className="flex justify-between text-xs text-violet-700 dark:text-violet-300 font-medium">
            <span>Gift Card ({appliedGiftCard?.code})</span>
            <span className="font-mono tabular-nums">
              -{formatMoney(appliedGiftCardMinor, sym)}
            </span>
          </div>
        )}
        <div className="flex justify-between text-xs text-[#64748B] dark:text-slate-300 font-medium">
          <span>
            Tax ({taxLabel || 'VAT'}
            {taxIncludedInPrice ? ' · Incl. in price' : ''})
          </span>
          <span className="font-mono tabular-nums text-[#172033] dark:text-white">
            {formatTaxDisplayValue({
              taxMinor: totals.taxMinor,
              currencySymbol: sym,
              defaultTaxRateBps,
              taxDisplayMode,
            })}
          </span>
        </div>
        <div className="flex justify-between text-base font-bold text-[#172033] dark:text-white pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
          <span>
            {appliedStoreCreditMinor > 0 || loyaltyDiscountMinor > 0 || appliedGiftCardMinor > 0
              ? 'Payable Total'
              : 'Grand Total'}
          </span>
          <span className="font-mono tabular-nums text-[#16A34A] dark:text-emerald-400">
            {formatMoney(netPayableDueMinor, sym)}
          </span>
        </div>

        {loyaltyCreditPlanEnabled &&
          selectedCustomer &&
          loyaltyEarnRateBps > 0 &&
          loyaltyPointValueMinor > 0 &&
          netPayableDueMinor > 0 && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 font-mono tabular-nums font-semibold">
              Est. Loyalty Earned: +
              {Math.floor(
                (netPayableDueMinor * loyaltyEarnRateBps) / (10000 * loyaltyPointValueMinor)
              )}{' '}
              pts
            </p>
          )}

        {cart.length > 0 && quickCashSuggestionsMinor.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[10px] font-semibold text-[#64748B] dark:text-slate-400 mr-0.5">
              Quick Cash:
            </span>
            {quickCashSuggestionsMinor.slice(0, 3).map((amtMinor, idx) => (
              <button
                key={amtMinor}
                type="button"
                disabled={!isOperational}
                onClick={() => onQuickCash(amtMinor)}
                className="px-2.5 py-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-[#2563EB] text-[11px] font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-200 whitespace-nowrap disabled:opacity-50"
              >
                {idx === 0 ? 'Exact' : formatMoney(amtMinor, sym)}
              </button>
            ))}
          </div>
        )}

        {!isOperational && (
          <p className="text-xs text-[#DC2626] dark:text-red-200 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg p-2.5">
            {blockingReason || 'Subscription is inactive. Renew in Plan & Billing to process sales.'}
          </p>
        )}

        <div className="flex items-center gap-2 pt-1">
          {cart.length > 0 && (
            <button
              type="button"
              onClick={onOpenHoldModal}
              className="api-pill-btn py-2.5 px-3.5 text-amber-800 dark:text-amber-300 text-xs font-semibold whitespace-nowrap"
              title="Park current order (F4)"
            >
              <PauseCircle className="w-4 h-4 text-[#F59E0B]" />
              Hold
            </button>
          )}
          <button
            type="button"
            disabled={cart.length === 0 || !isOperational}
            onClick={onOpenPayment}
            className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-xs transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <CreditCard className="w-4 h-4" />
            Complete Sale
          </button>
        </div>
      </div>
    </div>
  );
});
