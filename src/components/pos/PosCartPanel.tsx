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
  RotateCcw,
  ShieldCheck,
  ShoppingCart,
  Table2,
  Tag,
  UserPlus,
  X,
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
  heldOrdersCount?: number;
  onOpenHeldOrders?: () => void;
  lastClearedCount?: number;
  onUndoClearCart?: () => void;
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
  heldOrdersCount = 0,
  onOpenHeldOrders,
  lastClearedCount = 0,
  onUndoClearCart,
}: PosCartPanelProps) {
  const [showExtras, setShowExtras] = useState(false);
  const [showDiscount, setShowDiscount] = useState(false);
  const [expandedLineKey, setExpandedLineKey] = useState<string | null>(null);
  const hasActiveExtras = Boolean(
    appliedPromo || appliedGiftCard || promoCodeInput || giftCardInput || orderNote
  );
  const hasActiveDiscount = Boolean(
    Number(orderDiscountInput) > 0 || discountOverrideGranted
  );
  const extrasOpen = showExtras || hasActiveExtras;
  const discountOpen = showDiscount || hasActiveDiscount;

  return (
    <div
      className={`w-full lg:w-[380px] xl:w-[420px] 2xl:w-[440px] shrink-0 bg-white dark:bg-[#111C2E] border border-[#BFCFE4] dark:border-slate-800 rounded-xl shadow-[0_6px_22px_-8px_rgba(15,31,56,0.2)] overflow-hidden flex flex-col lg:h-[calc(100%-3rem)] lg:self-start lg:min-h-0 ${
        mobileTab === 'catalog' ? 'hidden lg:flex' : 'flex'
      }`}
    >
      <div className="shrink-0 px-3.5 py-2 bg-gradient-to-r from-[#0F1F38] to-[#1E3352] text-white flex items-center justify-between gap-2 border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-[#2563EB] shadow-sm shadow-blue-900/40 text-white flex items-center justify-center shrink-0">
            <ShoppingCart className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[13.5px] font-bold tracking-tight text-white truncate">
              Current Order
              {cart.length > 0 && (
                <span className="ml-1.5 text-xs font-semibold tabular-nums text-blue-200">
                  ({totalCartItems})
                </span>
              )}
            </h2>
            <p className="text-[11px] text-slate-300 truncate">
              {activeBranchCode || 'POS'} · {priceTier === 'wholesale' ? 'Wholesale' : 'Retail'}
            </p>
          </div>
        </div>
        {cart.length > 0 && (
          <div className="flex items-center gap-1.5 shrink-0">
            {confirmClearCart ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onClearCartConfirmed}
                  className="px-2 py-1 rounded-md bg-[#DC2626] hover:bg-red-700 text-white text-[11px] font-semibold whitespace-nowrap transition-colors"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearCart(false)}
                  className="px-1.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearCart(true)}
                className="px-2 py-1 rounded-md text-[11px] font-semibold text-red-200 hover:text-red-100 hover:bg-white/10 transition-colors whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {activeQuotationNumber && (
        <div className="shrink-0 px-4 py-2 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-800 flex items-center justify-between gap-2 text-xs">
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
      <div className="shrink-0 px-3 py-1.5 border-b border-[#D0DDEE] dark:border-slate-800 space-y-1.5 bg-[#EEF4FC] dark:bg-slate-900/40">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#64748B] dark:text-slate-400">
            Price Tier
            {!wholesalePlanEnabled && <span className="ml-1 text-[10px]">(Business+)</span>}
          </span>
          <div className="inline-flex rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] p-0.5">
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
                  className={`px-2.5 py-0.5 text-[11px] font-semibold rounded-md capitalize transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                    priceTier === tier
                      ? 'bg-[#EFF6FF] dark:bg-blue-950/70 text-[#1D4ED8] dark:text-blue-200 ring-1 ring-[#BFDBFE] dark:ring-blue-800/70'
                      : 'text-[#64748B] dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  {tier}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Select Customer"
            value={selectedCustomerId}
            onChange={(e) => setSelectedCustomerId(e.target.value)}
            className="flex-1 h-8.5 px-2.5 text-xs font-medium bg-white dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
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
              className="inline-flex items-center justify-center h-8.5 w-8.5 rounded-lg bg-white dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#475569] hover:text-[#2563EB] hover:border-[#2563EB] hover:bg-[#EFF6FF] dark:text-slate-300 dark:hover:text-blue-300 dark:hover:bg-blue-950/50 transition-colors shrink-0"
              title="Register New Customer"
              aria-label="Register New Customer"
            >
              <UserPlus className="w-4 h-4" />
            </button>
          )}
        </div>
        {selectedCustomer && (
          <div className="text-[11px] px-3 py-2 rounded-lg bg-white dark:bg-slate-800/80 border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-200 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B] dark:text-slate-300">
                {selectedCustomer.phone || 'No phone'} ·{' '}
                <span className="tabular-nums">{selectedCustomer.transactionCount}</span>{' '}
                visits
              </span>
              <span className="tabular-nums font-semibold text-[#16A34A] dark:text-emerald-400">
                Lifetime: {formatMoney(selectedCustomer.totalPurchasesMinor, sym)}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0] dark:border-slate-700 tabular-nums">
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

      {/* Cart Column Micro-Header */}
      {cart.length > 0 && (
        <div className="shrink-0 px-3 py-1.5 bg-[#E4EDF9] dark:bg-slate-900/50 border-b border-[#D0DDEE] dark:border-slate-800/80 flex items-center gap-1.5 text-[10.5px] font-semibold text-[#334155] dark:text-slate-400">
          <span className="flex-1 min-w-0">Item</span>
          <span className="w-[78px] text-center shrink-0">Qty</span>
          <span className="w-[68px] text-right shrink-0">Amount</span>
          <span className="w-4 shrink-0" aria-hidden="true" />
        </div>
      )}

      {/* Cart Items — Compact Single Row per Product */}
      <div className="pos-scroll flex-1 min-h-0 px-2.5 py-1 max-h-[292px] lg:max-h-none overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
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
          const isExpanded = expandedLineKey === line.lineKey;
          const totalBaseDeducted = roundStockQty(line.quantity * line.conversionFactor, 4);
          const lineFefoHint = line.product.trackExpiryBatch
            ? getEarliestBatchHint(stockBatches, activeBranchId, line.product.productId)
            : null;
          const locOpts =
            line.locationId && norm.trackInventory
              ? getProductLocationOptions(line.product.productId)
              : branchLocations.map((loc) => ({
                  location: loc,
                  inv: undefined,
                  availQty: 0,
                }));
          const canSwitchLineLoc =
            Boolean(line.locationId) &&
            isAllLocationsMode &&
            canOverrideLocation &&
            branchLocations.length > 1 &&
            locOpts.length > 1;
          const hasLineDetails =
            sellableUnits.length > 1 ||
            canApplyDiscounts ||
            restaurantOrderDetailsActive ||
            canSwitchLineLoc ||
            line.conversionFactor > 1 ||
            Boolean(lineFefoHint) ||
            (Boolean(line.locationId) &&
              (isAllLocationsMode ||
                Boolean(
                  activeSellingLocation && line.locationId !== activeSellingLocation.locationId
                )));
          const hasActiveLineMod =
            line.discountMinor > 0 || Boolean(line.itemNote) || line.conversionFactor > 1;

          return (
            <div
              key={line.lineKey}
              className={`py-2 px-1 -mx-1 rounded-lg transition-colors ${
                isHighlighted
                  ? 'bg-blue-50 dark:bg-blue-950/50'
                  : 'hover:bg-[#F8FAFC] dark:hover:bg-slate-800/35'
              }`}
            >
              {/* Single Row: Name | Stepper | Total | Remove */}
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    if (!hasLineDetails) return;
                    setExpandedLineKey((prev) => (prev === line.lineKey ? null : line.lineKey));
                  }}
                  title={`${line.product.name} · ${formatMoney(line.unitPriceMinor, sym)}/${line.unitCode}${hasLineDetails ? ' (click for options)' : ''}`}
                  className={`flex-1 min-w-0 text-left flex items-center gap-1 ${
                    hasLineDetails ? 'cursor-pointer group' : 'cursor-default'
                  }`}
                >
                  <span className="text-[11.5px] font-semibold text-[#0F172A] dark:text-slate-100 truncate group-hover:text-[#2563EB] dark:group-hover:text-blue-400 transition-colors">
                    {line.product.name}
                  </span>
                  {hasActiveLineMod && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                      title="Has discount, note, or pack unit"
                    />
                  )}
                  {hasLineDetails && (
                    isExpanded ? (
                      <ChevronUp className="w-3 h-3 text-[#94A3B8] group-hover:text-[#2563EB] dark:group-hover:text-blue-400 shrink-0 transition-colors" />
                    ) : (
                      <ChevronDown className="w-3 h-3 text-[#94A3B8] group-hover:text-[#2563EB] dark:group-hover:text-blue-400 shrink-0 transition-colors" />
                    )
                  )}
                </button>

                <div className="flex items-center border border-[#E2E8F0] dark:border-slate-700 rounded-md overflow-hidden shrink-0 h-6 bg-white dark:bg-[#0B1320]">
                  <button
                    type="button"
                    onClick={() => updateCartQty(line.lineKey, norm.allowDecimalQty ? -0.5 : -1)}
                    className="w-5 h-full flex items-center justify-center text-[#475569] dark:text-slate-300 hover:bg-[#F1F5F9] dark:hover:bg-slate-800 transition-colors"
                    aria-label={`Decrease quantity for ${line.product.name}`}
                  >
                    <Minus className="w-2.5 h-2.5" />
                  </button>
                  <input
                    type="number"
                    step={norm.allowDecimalQty ? '0.01' : '1'}
                    min={norm.allowDecimalQty ? '0.01' : String(line.minSellQty || 1)}
                    aria-label={`Quantity for ${line.product.name}`}
                    value={line.quantity}
                    onChange={(e) => setCartLineQty(line.lineKey, e.target.value)}
                    className="w-9 h-full text-center text-[11px] tabular-nums font-semibold bg-transparent text-[#0F172A] dark:text-slate-100 border-x border-[#E2E8F0] dark:border-slate-700 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <button
                    type="button"
                    onClick={() => updateCartQty(line.lineKey, norm.allowDecimalQty ? 0.5 : 1)}
                    className="w-5 h-full flex items-center justify-center text-[#475569] dark:text-slate-300 hover:bg-[#F1F5F9] dark:hover:bg-slate-800 transition-colors"
                    aria-label={`Increase quantity for ${line.product.name}`}
                  >
                    <Plus className="w-2.5 h-2.5" />
                  </button>
                </div>

                <span className="w-[68px] text-right text-[11.5px] font-bold tabular-nums text-[#0F172A] dark:text-slate-100 shrink-0">
                  {formatMoney(lineCalc.lineTotalMinor, sym)}
                </span>

                <button
                  type="button"
                  onClick={() => {
                    if (expandedLineKey === line.lineKey) setExpandedLineKey(null);
                    setCart((prev) => prev.filter((x) => x.lineKey !== line.lineKey));
                  }}
                  className="text-slate-400 hover:text-[#DC2626] dark:text-slate-500 dark:hover:text-red-400 p-0.5 rounded transition-colors shrink-0"
                  aria-label={`Remove ${line.product.name}`}
                  title="Remove item"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Optional Tap-to-Expand Item Options (Unit, Discount, Location, Kitchen Note) */}
              {isExpanded && (
                <div className="mt-1.5 px-2 py-1.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-900/70 border border-[#E2E8F0] dark:border-slate-700/80 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] text-[#64748B] dark:text-slate-400">
                    <span className="font-mono">
                      {formatMoney(line.unitPriceMinor, sym)}/{line.unitCode}
                      {line.conversionFactor > 1 && (
                        <span className="ml-1 text-[#0D9488] dark:text-teal-400 font-semibold">
                          · -{totalBaseDeducted} {norm.baseUnit}
                        </span>
                      )}
                    </span>
                    {lineFefoHint && (
                      <span className="font-mono text-[#0D9488] dark:text-teal-400">
                        FEFO: {lineFefoHint.batchNumber} ({lineFefoHint.expiryDate})
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {sellableUnits.length > 1 && (
                      <select
                        aria-label={`Selling unit for ${line.product.name}`}
                        value={line.unitCode}
                        onChange={(e) => changeCartLineUnit(line.lineKey, e.target.value)}
                        className="h-7 px-1.5 text-[10.5px] font-mono font-semibold bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      >
                        {sellableUnits.map((u) => (
                          <option key={u.unitCode} value={u.unitCode}>
                            {u.unitCode} ({u.conversionFactor}×)
                          </option>
                        ))}
                      </select>
                    )}

                    {canSwitchLineLoc && line.locationId && (
                      <select
                        aria-label={`Selling location for ${line.product.name}`}
                        value={line.locationId}
                        onChange={(e) => changeCartLineLocation(line.lineKey, e.target.value)}
                        className="h-7 px-1.5 text-[10.5px] font-semibold bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded text-teal-800 dark:text-teal-200 focus:outline-none focus:border-[#0D9488]"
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
                    )}

                    {!canSwitchLineLoc &&
                      line.locationId &&
                      (isAllLocationsMode ||
                        (activeSellingLocation &&
                          line.locationId !== activeSellingLocation.locationId)) && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300">
                          <MapPin className="w-2.5 h-2.5" />
                          {line.locationName || 'Default Location'}
                        </span>
                      )}

                    {canApplyDiscounts && (
                      <div className="flex items-center gap-1 ml-auto">
                        <span className="text-[10.5px] font-medium text-[#64748B] dark:text-slate-400">
                          Disc:
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={fromMinorUnits(line.discountMinor) || ''}
                          onChange={(e) => updateLineDiscount(line.lineKey, e.target.value)}
                          placeholder="0.00"
                          className="w-16 h-7 px-1.5 text-right text-[11px] font-mono bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded"
                        />
                      </div>
                    )}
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
                      placeholder="Kitchen/bar note..."
                      maxLength={240}
                      className="w-full h-7 px-2 text-[11px] bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/50 rounded text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-amber-500"
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}

        {cart.length === 0 && (
          <div className="h-full min-h-[96px] flex flex-col items-center justify-center gap-2 py-5 px-4 text-center">
            <span className="w-10 h-10 rounded-full bg-[#F1F5F9] dark:bg-slate-800/80 flex items-center justify-center text-[#94A3B8] dark:text-slate-500">
              <ShoppingCart className="w-4.5 h-4.5" />
            </span>
            <p className="text-xs font-medium text-[#64748B] dark:text-slate-400">
              Cart is empty
            </p>
            <p className="text-[11px] text-[#94A3B8] dark:text-slate-500">
              Tap a product or scan a barcode
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
              {lastClearedCount > 0 && onUndoClearCart && (
                <button
                  type="button"
                  onClick={onUndoClearCart}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#BFDBFE] dark:border-blue-800 bg-[#EFF6FF] dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-[#1D4ED8] dark:text-blue-200 text-[11px] font-semibold transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Undo clear ({lastClearedCount} {lastClearedCount === 1 ? 'item' : 'items'})
                </button>
              )}
              {heldOrdersCount > 0 && onOpenHeldOrders && (
                <button
                  type="button"
                  onClick={onOpenHeldOrders}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/45 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-[11px] font-semibold transition-colors"
                >
                  <PauseCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  Resume {heldOrdersCount} held {heldOrdersCount === 1 ? 'order' : 'orders'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Totals & Checkout */}
      <div className="shrink-0 p-3.5 border-t border-[#C4D3E6] dark:border-slate-800 bg-gradient-to-b from-[#F5F9FF] to-[#EBF2FB] dark:bg-none dark:bg-[#0E1729] space-y-2 shadow-[0_-6px_20px_-14px_rgba(15,31,56,0.2)]">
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
                      : 'text-[#64748B] dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white'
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
                  className="flex-1 min-w-[70px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-amber-500"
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

        {/* Collapsible Discount & Extras Controls (only when cart has items) */}
        {cart.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              {canApplyDiscounts && (
                <button
                  type="button"
                  onClick={() => setShowDiscount((prev) => !prev)}
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold transition-colors ${
                    discountOpen
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-[#64748B] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  <Percent className="w-3 h-3 text-[#F59E0B]" />
                  <span>Discount</span>
                  {hasActiveDiscount && (
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                  )}
                  {discountOpen ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowExtras((prev) => !prev)}
                className={`inline-flex items-center gap-1 text-[11px] font-semibold transition-colors ${
                  canApplyDiscounts ? 'ml-auto' : ''
                } ${
                  extrasOpen
                    ? 'text-[#0D9488] dark:text-teal-300'
                    : 'text-[#64748B] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
                }`}
              >
                <Tag className="w-3 h-3 text-[#0D9488]" />
                <span>Note, promo &amp; gift card</span>
                {hasActiveExtras && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0D9488]" />
                )}
                {extrasOpen ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            </div>

            {canApplyDiscounts && discountOpen && (
              <div className="p-2 rounded-lg bg-[#F8FAFC] dark:bg-slate-900/60 border border-[#E2E8F0] dark:border-slate-700/80 space-y-1.5">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-[#475569] dark:text-slate-300 font-medium">
                    Order Discount ({sym})
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={orderDiscountInput}
                    onChange={(e) => setOrderDiscountInput(e.target.value)}
                    className="w-24 px-2 py-1 text-right font-mono bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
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
                          className="px-2 py-0.5 text-[10px] font-mono font-medium rounded border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-[#0F172A] dark:text-slate-200 transition-colors"
                        >
                          {pct === 0 ? 'Clear' : `${pct}%`}
                        </button>
                      ))}
                  </div>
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
                        className="w-20 px-2 py-1 text-right font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-md focus:outline-none focus:border-[#2563EB]"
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
                      className="w-20 px-2 py-1 text-right font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-md focus:outline-none focus:border-[#2563EB]"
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

        {cart.length > 0 && extrasOpen && (
          <div className="p-2 rounded-lg bg-[#F8FAFC] dark:bg-slate-900/60 border border-[#E2E8F0] dark:border-slate-700/80 space-y-1.5">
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
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
                <div className="flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-[#0D9488] shrink-0" />
                  <input
                    type="text"
                    value={promoCodeInput}
                    onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                    placeholder="Promo voucher code..."
                    className="flex-1 min-w-0 px-2.5 py-1 text-xs font-mono uppercase bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-md text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                    className="flex-1 min-w-0 px-2.5 py-1 text-xs font-mono uppercase bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-md text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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

        {cart.length > 0 && (
          <>
            <div className="flex justify-between text-xs text-[#64748B] dark:text-slate-300 font-medium pt-1.5 border-t border-[#E2E8F0] dark:border-slate-800">
              <span>Subtotal</span>
              <span className="tabular-nums text-[#0F172A] dark:text-white">
                {formatMoney(totals.subtotalMinor, sym)}
              </span>
            </div>
            {totals.discountMinor - appliedPromoDiscountMinor > 0 && (
              <div className="flex justify-between text-xs text-[#64748B] dark:text-slate-300 font-medium">
                <span>Discounts</span>
                <span className="tabular-nums text-[#0D9488] dark:text-teal-400">
                  -{formatMoney(Math.max(0, totals.discountMinor - appliedPromoDiscountMinor), sym)}
                </span>
              </div>
            )}
            {appliedPromoDiscountMinor > 0 && (
              <div className="flex justify-between text-xs text-[#0D9488] dark:text-teal-400 font-medium">
                <span>Promo ({appliedPromo?.code})</span>
                <span className="tabular-nums">
                  -{formatMoney(appliedPromoDiscountMinor, sym)}
                </span>
              </div>
            )}
            {loyaltyDiscountMinor > 0 && (
              <div className="flex justify-between text-xs text-amber-700 dark:text-amber-300 font-medium">
                <span>Loyalty Discount ({reqLoyaltyPoints} pts)</span>
                <span className="tabular-nums">
                  -{formatMoney(loyaltyDiscountMinor, sym)}
                </span>
              </div>
            )}
            {appliedStoreCreditMinor > 0 && (
              <div className="flex justify-between text-xs text-[#2563EB] dark:text-blue-300 font-medium">
                <span>Store Credit Applied</span>
                <span className="tabular-nums">
                  -{formatMoney(appliedStoreCreditMinor, sym)}
                </span>
              </div>
            )}
            {appliedGiftCardMinor > 0 && (
              <div className="flex justify-between text-xs text-violet-700 dark:text-violet-300 font-medium">
                <span>Gift Card ({appliedGiftCard?.code})</span>
                <span className="tabular-nums">
                  -{formatMoney(appliedGiftCardMinor, sym)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-xs text-[#64748B] dark:text-slate-300 font-medium">
              <span>
                Tax ({taxLabel || 'VAT'}
                {taxIncludedInPrice ? ' · Incl. in price' : ''})
              </span>
              <span className="tabular-nums text-[#0F172A] dark:text-white">
                {formatTaxDisplayValue({
                  taxMinor: totals.taxMinor,
                  currencySymbol: sym,
                  defaultTaxRateBps,
                  taxDisplayMode,
                })}
              </span>
            </div>
          </>
        )}
        <div
          className={`flex items-baseline justify-between ${
            cart.length > 0 ? 'pt-2.5 border-t border-[#E2E8F0] dark:border-slate-800' : 'pt-0.5'
          }`}
        >
          <span
            className={`text-xs font-bold tracking-wide ${
              cart.length > 0 ? 'text-[#475569] dark:text-slate-300' : 'text-[#94A3B8] dark:text-slate-500'
            }`}
          >
            {appliedStoreCreditMinor > 0 || loyaltyDiscountMinor > 0 || appliedGiftCardMinor > 0
              ? 'Payable Total'
              : 'Total'}
          </span>
          <span
            className={`text-[22px] leading-none font-extrabold tracking-tight tabular-nums ${
              cart.length > 0
                ? 'text-[#15803D] dark:text-emerald-400'
                : 'text-[#94A3B8] dark:text-slate-500'
            }`}
          >
            {formatMoney(netPayableDueMinor, sym)}
          </span>
        </div>

        {loyaltyCreditPlanEnabled &&
          selectedCustomer &&
          loyaltyEarnRateBps > 0 &&
          loyaltyPointValueMinor > 0 &&
          netPayableDueMinor > 0 && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 tabular-nums font-semibold">
              Est. Loyalty Earned: +
              {Math.floor(
                (netPayableDueMinor * loyaltyEarnRateBps) / (10000 * loyaltyPointValueMinor)
              )}{' '}
              pts
            </p>
          )}

        {cart.length > 0 && quickCashSuggestionsMinor.length > 0 && (
          <div className="grid grid-cols-3 gap-1.5 pt-0.5">
            {quickCashSuggestionsMinor.slice(0, 3).map((amtMinor, idx) => (
              <button
                key={amtMinor}
                type="button"
                disabled={!isOperational}
                onClick={() => onQuickCash(amtMinor)}
                title={idx === 0 ? 'Pay exact cash amount' : `Quick cash ${formatMoney(amtMinor, sym)}`}
                className="py-1.5 px-1 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/80 hover:border-[#2563EB] hover:bg-[#EFF6FF] hover:text-[#2563EB] dark:hover:text-blue-300 active:scale-[0.98] text-[11px] tabular-nums font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap truncate transition-colors disabled:opacity-50"
              >
                {idx === 0 ? 'Exact Cash' : formatMoney(amtMinor, sym)}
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
              className="h-11 px-3 rounded-xl border border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 hover:border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-[#334155] hover:text-amber-800 dark:text-slate-200 dark:hover:text-amber-200 text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors active:scale-[0.98]"
              title="Park current order (F4)"
            >
              <PauseCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>Hold</span>
              <kbd className="hidden sm:inline-block px-1 py-0.5 text-[9.5px] font-mono font-semibold text-[#64748B] dark:text-slate-400 bg-white dark:bg-slate-900 border border-[#DCE4F0] dark:border-slate-600 rounded leading-none">
                F4
              </kbd>
            </button>
          )}
          <button
            type="button"
            disabled={cart.length === 0 || !isOperational}
            onClick={onOpenPayment}
            className="flex-1 h-11 inline-flex items-center justify-center gap-2 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] active:scale-[0.985] text-white text-sm font-bold shadow-[0_6px_16px_-6px_rgba(37,99,235,0.65)] transition-[transform,box-shadow,background-color] whitespace-nowrap disabled:opacity-45 disabled:shadow-none disabled:cursor-not-allowed"
          >
            <CreditCard className="w-4 h-4 shrink-0" />
            <span>
              {cart.length > 0 ? `Pay ${formatMoney(netPayableDueMinor, sym)}` : 'Complete Sale'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
});
