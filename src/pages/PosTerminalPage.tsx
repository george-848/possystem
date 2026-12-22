import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Award,
  Barcode,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  Gift,
  LayoutGrid,
  List,
  MapPin,
  Minus,
  Monitor,
  Package,
  PauseCircle,
  Percent,
  Plus,
  Receipt,
  Search,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Table2,
  Tag,
  Trash2,
  UserPlus,
  Volume2,
  VolumeX,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  BarcodeScannerModal,
  type ScanFeedbackState,
} from '../components/BarcodeScannerModal';
import {
  HeldOrdersModal,
  HoldOrderModal,
  RecentReceiptsModal,
  ShiftDrawerModal,
  SupervisorPinModal,
  loadHeldOrders,
  saveHeldOrders,
  type HeldOrderRecord,
} from '../components/PosTerminalModals';
import { OfflineConnectivityBadge } from '../components/OfflineStatusIndicator';
import { ReceiptModal } from '../components/ReceiptModal';
import { ScannerConfigModal } from '../components/ScannerConfigModal';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { useOfflineQueueState } from '../hooks/useOfflineQueueState';
import {
  DEFAULT_SCANNER_CONFIG,
  isProductAvailableAtBranch,
  loadScannerConfig,
  parseScanInput,
  playScannerTone,
  saveScannerConfig,
  type ScannerInputConfig,
} from '../lib/barcode';
import { getEarliestBatchHint } from '../lib/batchFefo';
import {
  type CustomerDisplayPayload,
  publishCustomerDisplayState,
  subscribeCustomerDisplaySyncRequests,
} from '../lib/customerDisplayChannel';
import { loadDiningTables, saveDiningTables } from '../lib/extensionsStore';
import type { DiningTable } from '../types/extensions';
import {
  computeBomCostAndAvailability,
  computeBundleCostMarginAndAvailability,
  getSellableUnitsForProduct,
  ITEM_CLASSIFICATION_LABELS,
  normalizeProduct,
  resolveBarcodeOrSkuWithUnit,
  resolveUnitConfigForProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import {
  calculateLineAmounts,
  calculateOrderTotals,
  formatMoney,
  formatTaxDisplayValue,
  fromMinorUnits,
  resolveProductTaxCategory,
  toMinorUnits,
} from '../lib/money';
import {
  enqueueOfflineSale,
  getOfflineSalesQueue,
  loadOfflineCatalog,
  OFFLINE_QUEUE_UPDATED_EVENT,
  saveOfflineCatalog,
  shouldQueueOfflineError,
} from '../lib/offlineQueue';
import { sanitizeImageSrc } from '../lib/url';
import {
  canUserAccessLocation,
  getLocationTypeLabel,
  hasLocationPermission,
} from '../lib/multiLocationInventory';
import { isSuperAdminOrAccountOwner } from '../lib/permissions';
import {
  isRestaurantKdsActive,
  isRestaurantOrderDetailsActive,
  isRestaurantPrinterRoutingActive,
} from '../lib/restaurantRouting';
import { makeId } from '../services/auditService';
import {
  replayOfflineSalesQueue,
  syncCashSessionOfflineMarker,
} from '../services/offlineSyncService';
import { createCustomer } from '../services/operationsService';
import { fetchSaleItems, processPosSale, type PosPaymentSplit } from '../services/posService';
import { dispatchStationTicketsAfterSale } from '../services/restaurantService';
import {
  evaluatePromoDiscount,
  lookupGiftCard,
  lookupPromoCode,
} from '../services/vouchersService';
import type {
  BranchInventory,
  GiftCard,
  ManufacturingBom,
  PriceTier,
  Product,
  ProductUnitConfig,
  PromoCode,
  Quotation,
  RestaurantOrderType,
  Sale,
  SaleItem,
  SinglePaymentMethod,
} from '../types/pos';

const ALL_SELLABLE_LOCATIONS_VALUE = '__all_sellable__';

interface CartLine {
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

export function PosTerminalPage() {
  const {
    userProfile,
    userRole,
    organization,
    activeBranchId,
    activeBranch,
    systemSettings,
    hasPermission,
  } = useAuth();
  const {
    products,
    categories,
    branchInventory,
    inventoryLocations,
    locationInventory,
    customers,
    cashSessions,
    sales,
    manufacturingBoms,
    stockBatches,
    printers,
  } = useData();
  const { terminals, entitlements, entitlementsLoading, memberships, hasFeature } = useEntitlements();
  const { notify } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);
  const {
    isOnline,
    offlineTerminalCount,
    queuedCount: queuedOfflineCount,
    failedCount: failedOfflineCount,
  } = useOfflineQueueState(organization?.organizationId, {
    includeRemoteTerminals: false,
  });

  const handleManualSyncQueue = useCallback(async () => {
    const orgId = organization?.organizationId;
    if (!orgId || syncingOfflineQueue) return;
    setSyncingOfflineQueue(true);
    try {
      const res = await replayOfflineSalesQueue({
        organizationId: orgId,
        settingId: systemSettings?.settingId,
      });
      if (res.syncedCount > 0) {
        notify('success', 'Offline Sales Synced', `${res.syncedCount} queued checkout(s) synced.`);
      } else if (res.failedCount > 0) {
        notify('error', 'Sync Needs Attention', `${res.failedCount} checkout(s) failed auto-sync.`);
      }
    } finally {
      setSyncingOfflineQueue(false);
    }
  }, [organization?.organizationId, systemSettings?.settingId, syncingOfflineQueue, notify]);

  const branchTerminals = useMemo(
    () => terminals.filter((t) => t.branchId === activeBranchId && t.status === 'active'),
    [terminals, activeBranchId]
  );
  const [selectedTerminalId, setSelectedTerminalId] = useState('');
  useEffect(() => {
    if (branchTerminals.length > 0 && !branchTerminals.some((t) => t.terminalId === selectedTerminalId)) {
      setSelectedTerminalId(branchTerminals[0].terminalId);
    } else if (branchTerminals.length === 0) {
      setSelectedTerminalId('');
    }
  }, [branchTerminals, selectedTerminalId]);

  const [barcodeInput, setBarcodeInput] = useState('');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [menuView, setMenuView] = useState<'compact' | 'list'>('compact');
  const [onlyStockedAtLocation, setOnlyStockedAtLocation] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('pos_only_stocked_here');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const toggleOnlyStockedAtLocation = useCallback(() => {
    setOnlyStockedAtLocation((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('pos_only_stocked_here', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderDiscountInput, setOrderDiscountInput] = useState('0');
  const [orderNote, setOrderNote] = useState('');
  const [orderType, setOrderType] = useState<RestaurantOrderType>('dine_in');
  const [tableNumber, setTableNumber] = useState('');
  const restaurantOrderDetailsActive = isRestaurantOrderDetailsActive(systemSettings);
  const restaurantDispatchActive =
    isRestaurantKdsActive(systemSettings) || isRestaurantPrinterRoutingActive(systemSettings);
  const [branchDiningTables, setBranchDiningTables] = useState<DiningTable[]>([]);

  useEffect(() => {
    if (!restaurantOrderDetailsActive || !organization?.organizationId) {
      setBranchDiningTables([]);
      return;
    }
    const targetBranch = activeBranchId || 'main';
    const refresh = () => {
      setBranchDiningTables(
        loadDiningTables(organization.organizationId).filter((t) => t.branchId === targetBranch)
      );
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [restaurantOrderDetailsActive, organization?.organizationId, activeBranchId]);

  useEffect(() => {
    if (!restaurantOrderDetailsActive) return;
    const params = new URLSearchParams(location.search);
    const paramOrderType = params.get('orderType');
    const paramTable = params.get('table');
    if (
      paramOrderType === 'dine_in' ||
      paramOrderType === 'takeaway' ||
      paramOrderType === 'delivery'
    ) {
      setOrderType(paramOrderType);
    }
    if (paramTable) {
      setTableNumber(paramTable.slice(0, 40));
    }
  }, [location.search, restaurantOrderDetailsActive]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [priceTier, setPriceTier] = useState<PriceTier>('retail');
  const [loyaltyPointsInput, setLoyaltyPointsInput] = useState('0');
  const [storeCreditInput, setStoreCreditInput] = useState('0');
  const [allowCreditSale, setAllowCreditSale] = useState(false);
  const [discountOverrideGranted, setDiscountOverrideGranted] = useState(false);
  const [wholesaleOverrideGranted, setWholesaleOverrideGranted] = useState(false);
  const [creditOverrideGranted, setCreditOverrideGranted] = useState(false);
  const [overrideApprovedBy, setOverrideApprovedBy] = useState('');
  const [pinModalContext, setPinModalContext] = useState<{
    reason: 'discount' | 'credit' | 'wholesale' | 'credit_sale';
    title: string;
    subtitle: string;
  } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => makeId('idem'));

  // Quotation conversion, Promo Code & Gift Card states
  const skipNextCustomerTierResetRef = useRef(false);
  const [activeQuotationId, setActiveQuotationId] = useState<string | null>(null);
  const [activeQuotationNumber, setActiveQuotationNumber] = useState<string | null>(null);
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<PromoCode | null>(null);
  const [promoValidating, setPromoValidating] = useState(false);
  const [giftCardInput, setGiftCardInput] = useState('');
  const [appliedGiftCard, setAppliedGiftCard] = useState<GiftCard | null>(null);
  const [giftCardValidating, setGiftCardValidating] = useState(false);

  // Hold / Park orders
  const [heldOrders, setHeldOrders] = useState<HeldOrderRecord[]>([]);
  const [showHoldModal, setShowHoldModal] = useState(false);
  const [showHeldOrders, setShowHeldOrders] = useState(false);

  // Recent branch receipts & shift drawer peek
  const [showRecentReceipts, setShowRecentReceipts] = useState(false);
  const [loadingReprintId, setLoadingReprintId] = useState<string | null>(null);
  const [showShiftDrawer, setShowShiftDrawer] = useState(false);

  // Barcode utility states
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const cartRef = useRef<CartLine[]>(cart);
  cartRef.current = cart;
  const [confirmClearCart, setConfirmClearCart] = useState(false);
  const [showCameraScanner, setShowCameraScanner] = useState(false);
  const [showScannerConfig, setShowScannerConfig] = useState(false);
  const [scannerConfig, setScannerConfig] = useState<ScannerInputConfig>(DEFAULT_SCANNER_CONFIG);
  const [lastScan, setLastScan] = useState<ScanFeedbackState | null>(null);
  const [highlightedProductId, setHighlightedProductId] = useState<string | null>(null);

  const wedgeEnabled = scannerConfig.wedgeEnabled;
  const soundEnabled = scannerConfig.soundEnabled;

  useEffect(() => {
    if (!organization?.organizationId || !activeBranchId) {
      setScannerConfig(DEFAULT_SCANNER_CONFIG);
      return;
    }
    setScannerConfig(loadScannerConfig(organization.organizationId, activeBranchId));
  }, [organization?.organizationId, activeBranchId]);

  const updateScannerConfig = useCallback(
    (updater: ScannerInputConfig | ((prev: ScannerInputConfig) => ScannerInputConfig)) => {
      setScannerConfig((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        if (organization?.organizationId && activeBranchId) {
          saveScannerConfig(organization.organizationId, activeBranchId, next);
        }
        return next;
      });
    },
    [organization?.organizationId, activeBranchId]
  );

  // Quick customer modal
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');

  // Mobile / tablet responsive pane switcher (< lg)
  const [mobileTab, setMobileTab] = useState<'catalog' | 'cart'>('catalog');

  // Payment modal
  const [showPayment, setShowPayment] = useState(false);
  const [splitPayments, setSplitPayments] = useState<
    Array<{ method: SinglePaymentMethod; amountStr: string; reference: string }>
  >([{ method: 'cash', amountStr: '', reference: '' }]);
  const [activeSplitIdx, setActiveSplitIdx] = useState(0);
  const [processingSale, setProcessingSale] = useState(false);

  // Receipt modal
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [receiptItems, setReceiptItems] = useState<SaleItem[]>([]);

  const sym = organization?.currencySymbol || 'GH₵';
  const defaultTaxRateBps = organization?.defaultTaxRateBps || 0;
  const defaultTaxCategory = organization?.defaultTaxCategory || 'standard';
  const taxIncludedInPrice = Boolean(systemSettings?.taxIncludedInPrice);
  const canApplyDiscounts = hasPermission('sales.edit');
  const configuredMaxDiscountPct = systemSettings?.maxCashierDiscountPct ?? 10;
  const maxDiscountPct = discountOverrideGranted ? 100 : configuredMaxDiscountPct;
  const loyaltyPointValueMinor = Math.max(0, systemSettings?.loyaltyPointValueMinor ?? 0);
  const loyaltyEarnRateBps = Math.max(0, systemSettings?.loyaltyEarnRateBps ?? 0);
  const supportedMethods = systemSettings?.supportedPaymentMethods || [
    'cash',
    'mobile_money',
    'card',
    'bank_transfer',
  ];

  const isOwnerOrSuperAdmin = useMemo(
    () =>
      isSuperAdminOrAccountOwner({
        user: userProfile,
        role: userRole,
        organization,
        memberships,
      }),
    [userProfile, userRole, organization, memberships]
  );

  const wholesalePlanEnabled = hasFeature('wholesale_pricing');
  const loyaltyCreditPlanEnabled = hasFeature('loyalty_credit');
  const canSwitchWholesale =
    wholesalePlanEnabled &&
    (hasPermission('sales.wholesale') || hasPermission('sales.approve') || isOwnerOrSuperAdmin);
  const canCreditSaleRole =
    loyaltyCreditPlanEnabled &&
    (hasPermission('sales.credit') || hasPermission('sales.approve') || isOwnerOrSuperAdmin);
  const canBypassLimitsDirectly = hasPermission('sales.approve') || isOwnerOrSuperAdmin;
  const canOverrideLocation = hasPermission('pos.location.override') || isOwnerOrSuperAdmin;

  const activeCashSession = useMemo(() => {
    const branchOpen = cashSessions.filter(
      (c) => c.branchId === activeBranchId && c.status === 'open'
    );
    const own = branchOpen.find((c) => c.cashierId === userProfile?.uid);
    if (own) return own;
    if (isOwnerOrSuperAdmin) {
      return branchOpen.find((c) => (c.reopenCount || 0) > 0) || branchOpen[0] || null;
    }
    return null;
  }, [cashSessions, activeBranchId, userProfile, isOwnerOrSuperAdmin]);

  const branchSales = useMemo(
    () => sales.filter((s) => s.branchId === activeBranchId),
    [sales, activeBranchId]
  );

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.customerId === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const getUnitPriceForTier = useCallback(
    (
      product: Product,
      inv: BranchInventory | undefined,
      tier: PriceTier,
      unitConfig?: ProductUnitConfig
    ): number => {
      const resolved =
        unitConfig || resolveUnitConfigForProduct(product, undefined, activeBranchId, inv || null);
      const retail = resolved.sellingPriceMinor;
      const unitWholesale = Number(resolved.wholesalePriceMinor || 0);
      const baseProductWholesale =
        resolved.conversionFactor === 1 ? Number(product.wholesalePriceMinor || 0) : 0;
      const wholesale = unitWholesale > 0 ? unitWholesale : baseProductWholesale;
      return tier === 'wholesale' && wholesale > 0 ? wholesale : retail;
    },
    [activeBranchId]
  );

  const applyPriceTierToCart = useCallback(
    (nextTier: PriceTier) => {
      setPriceTier(nextTier);
      setCart((prev) =>
        prev.map((line) => {
          const inv = effectiveBranchInventory.find(
            (i) => i.branchId === activeBranchId && i.productId === line.product.productId
          );
          const unitCfg = resolveUnitConfigForProduct(
            line.product,
            line.unitCode,
            activeBranchId,
            inv || null
          );
          const nextPrice = getUnitPriceForTier(line.product, inv, nextTier, unitCfg);
          return nextPrice === line.unitPriceMinor
            ? line
            : { ...line, unitPriceMinor: nextPrice };
        })
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeBranchId, getUnitPriceForTier]
  );

  const handleSelectPriceTier = (nextTier: PriceTier) => {
    if (nextTier === 'retail') {
      applyPriceTierToCart('retail');
      return;
    }
    if (!wholesalePlanEnabled) {
      notify(
        'info',
        'Business Plan Feature',
        'Wholesale & tiered pricing requires the Business plan or higher.'
      );
      return;
    }
    const customerIsWholesale = selectedCustomer?.priceTier === 'wholesale';
    if (!canSwitchWholesale && !wholesaleOverrideGranted && !customerIsWholesale) {
      setPinModalContext({
        reason: 'wholesale',
        title: 'Wholesale Pricing Override',
        subtitle:
          'Cashiers require Supervisor PIN authorization to manually switch a retail order to wholesale prices.',
      });
      return;
    }
    applyPriceTierToCart('wholesale');
  };

  useEffect(() => {
    if (skipNextCustomerTierResetRef.current) {
      skipNextCustomerTierResetRef.current = false;
      return;
    }
    const nextTier: PriceTier =
      wholesalePlanEnabled && selectedCustomer?.priceTier === 'wholesale' ? 'wholesale' : 'retail';
    applyPriceTierToCart(nextTier);
    setLoyaltyPointsInput('0');
    setStoreCreditInput('0');
    setAllowCreditSale(false);
    setCreditOverrideGranted(false);
    setWholesaleOverrideGranted(false);
  }, [selectedCustomerId, selectedCustomer?.priceTier, wholesalePlanEnabled, applyPriceTierToCart]);

  // Sync parked/held orders for current organization + branch
  useEffect(() => {
    if (!organization?.organizationId || !activeBranchId) {
      setHeldOrders([]);
      return;
    }
    setHeldOrders(loadHeldOrders(organization.organizationId, activeBranchId));
  }, [organization?.organizationId, activeBranchId]);

  const persistHeldOrders = useCallback(
    (next: HeldOrderRecord[]) => {
      setHeldOrders(next);
      if (organization?.organizationId && activeBranchId) {
        saveHeldOrders(organization.organizationId, activeBranchId, next);
      }
    },
    [organization?.organizationId, activeBranchId]
  );

  const [offlineQueuedQtyMap, setOfflineQueuedQtyMap] = useState<Map<string, number>>(
    () => new Map()
  );
  const [selectedLocationOverride, setSelectedLocationOverride] = useState('');

  useEffect(() => {
    setSelectedLocationOverride('');
  }, [activeBranchId, selectedTerminalId]);

  useEffect(() => {
    if (!organization?.organizationId || !activeBranchId) return;
    if (!isOnline) return;
    if (products.length === 0 && branchInventory.length === 0) return;
    saveOfflineCatalog({
      organizationId: organization.organizationId,
      branchId: activeBranchId,
      cachedAtIso: new Date().toISOString(),
      products,
      categories,
      inventory: branchInventory.filter((i) => i.branchId === activeBranchId),
      locations: inventoryLocations.filter((l) => l.branchId === activeBranchId),
      locationInventory: locationInventory.filter((li) => li.branchId === activeBranchId),
    });
  }, [
    organization?.organizationId,
    activeBranchId,
    isOnline,
    products,
    categories,
    branchInventory,
    inventoryLocations,
    locationInventory,
  ]);

  const cachedOfflineCatalog = useMemo(() => {
    if (!organization?.organizationId || !activeBranchId) return null;
    if (products.length > 0 && branchInventory.length > 0) return null;
    return loadOfflineCatalog(organization.organizationId, activeBranchId);
  }, [organization?.organizationId, activeBranchId, products.length, branchInventory.length]);

  const effectiveProducts = products.length > 0 ? products : cachedOfflineCatalog?.products || [];
  const effectiveCategories =
    categories.length > 0 ? categories : cachedOfflineCatalog?.categories || [];
  const effectiveBranchInventory =
    branchInventory.length > 0 ? branchInventory : cachedOfflineCatalog?.inventory || [];
  const effectiveLocations =
    inventoryLocations.length > 0 ? inventoryLocations : cachedOfflineCatalog?.locations || [];
  const effectiveLocationInventory =
    locationInventory.length > 0
      ? locationInventory
      : cachedOfflineCatalog?.locationInventory || [];

  const branchLocations = useMemo(
    () =>
      effectiveLocations.filter(
        (l) =>
          l.branchId === activeBranchId &&
          l.status === 'active' &&
          l.isSellableLocation !== false &&
          canUserAccessLocation(userProfile, userRole, l) &&
          hasLocationPermission(userProfile, userRole, l, 'sell')
      ),
    [effectiveLocations, activeBranchId, userProfile, userRole]
  );

  const selectedTerminal = useMemo(
    () => branchTerminals.find((t) => t.terminalId === selectedTerminalId) || null,
    [branchTerminals, selectedTerminalId]
  );

  const defaultSellingLocation = useMemo(() => {
    if (selectedTerminal?.defaultLocationId) {
      const termLoc = branchLocations.find((l) => l.locationId === selectedTerminal.defaultLocationId);
      if (termLoc) return termLoc;
    }
    return branchLocations.find((l) => l.isDefault) || branchLocations[0] || null;
  }, [branchLocations, selectedTerminal]);

  const isAllLocationsMode =
    canOverrideLocation &&
    branchLocations.length > 1 &&
    selectedLocationOverride === ALL_SELLABLE_LOCATIONS_VALUE;

  const activeSellingLocation = useMemo(() => {
    if (isAllLocationsMode) return null;
    if (canOverrideLocation && selectedLocationOverride) {
      const overridden = branchLocations.find((l) => l.locationId === selectedLocationOverride);
      if (overridden) return overridden;
    }
    return defaultSellingLocation;
  }, [isAllLocationsMode, canOverrideLocation, selectedLocationOverride, branchLocations, defaultSellingLocation]);

  const isAllowNegativeForLocation = useCallback(
    (locId?: string) => {
      if (organization?.allowNegativeInventory) return true;
      if (locId) {
        const loc = branchLocations.find((l) => l.locationId === locId);
        return Boolean(loc?.allowNegativeStock);
      }
      if (isAllLocationsMode) {
        return branchLocations.some((l) => l.allowNegativeStock);
      }
      return Boolean(activeSellingLocation?.allowNegativeStock);
    },
    [organization?.allowNegativeInventory, branchLocations, isAllLocationsMode, activeSellingLocation]
  );

  const allowNegative = Boolean(
    organization?.allowNegativeInventory ||
      (isAllLocationsMode
        ? branchLocations.some((l) => l.allowNegativeStock)
        : activeSellingLocation?.allowNegativeStock)
  );

  useEffect(() => {
    const orgId = organization?.organizationId;
    if (!orgId || !activeBranchId) {
      setOfflineQueuedQtyMap(new Map());
      return;
    }
    const refreshQueueQty = () => {
      const map = new Map<string, number>();
      for (const qSale of getOfflineSalesQueue(orgId)) {
        if (qSale.branchId !== activeBranchId) continue;
        for (const line of qSale.lines) {
          const factor = line.conversionFactor && line.conversionFactor > 0 ? line.conversionFactor : 1;
          const lineLocId = line.locationId || qSale.locationId || '';
          const scopedKey = `${lineLocId}::${line.productId}`;
          map.set(scopedKey, roundStockQty((map.get(scopedKey) || 0) + line.quantity * factor, 4));
        }
      }
      setOfflineQueuedQtyMap(map);
    };
    refreshQueueQty();
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, refreshQueueQty);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, refreshQueueQty);
    };
  }, [organization?.organizationId, activeBranchId]);

  const getQueuedQtyForLocation = useCallback(
    (productId: string, locId?: string) =>
      offlineQueuedQtyMap.get(`${locId || ''}::${productId}`) || 0,
    [offlineQueuedQtyMap]
  );

  const perLocationInventoryMap = useMemo(() => {
    const byProduct = new Map<string, Map<string, (typeof branchInventory)[number]>>();
    const productsWithAnyLocRowInBranch = new Set<string>();
    const locRowsByLocAndProduct = new Map<string, (typeof effectiveLocationInventory)[number]>();

    for (const li of effectiveLocationInventory) {
      if (li.branchId !== activeBranchId) continue;
      productsWithAnyLocRowInBranch.add(li.productId);
      locRowsByLocAndProduct.set(`${li.locationId}::${li.productId}`, li);
    }

    const allowedLocIds = new Set(branchLocations.map((l) => l.locationId));

    for (const inv of effectiveBranchInventory) {
      if (inv.branchId !== activeBranchId) continue;
      for (const loc of branchLocations) {
        const locInv = locRowsByLocAndProduct.get(`${loc.locationId}::${inv.productId}`);
        const queuedQty = getQueuedQtyForLocation(inv.productId, loc.locationId);
        let entry: (typeof branchInventory)[number] | null = null;
        if (locInv) {
          if (locInv.status === 'archived') continue;
          const baseAvail = Number(locInv.availableQuantity ?? locInv.quantityOnHand ?? 0);
          entry = {
            ...inv,
            quantityAvailable: roundStockQty(Math.max(0, baseAvail - queuedQty), 4),
            reorderLevel: locInv.reorderLevel ?? inv.reorderLevel,
            costPriceMinor: locInv.costPriceMinor ?? inv.costPriceMinor,
            sellingPriceMinor: locInv.sellingPriceMinor ?? inv.sellingPriceMinor,
            storageLocation: locInv.binLabel || loc.name,
          };
        } else if (loc.isDefault && !productsWithAnyLocRowInBranch.has(inv.productId)) {
          // Only fall back to consolidated branchInventory for legacy products
          // with zero locationInventory records anywhere in this branch.
          entry = {
            ...inv,
            quantityAvailable: roundStockQty(Math.max(0, inv.quantityAvailable - queuedQty), 4),
          };
        }
        if (!entry) continue;
        let locMap = byProduct.get(inv.productId);
        if (!locMap) {
          locMap = new Map();
          byProduct.set(inv.productId, locMap);
        }
        locMap.set(loc.locationId, entry);
      }
    }

    for (const li of effectiveLocationInventory) {
      if (li.branchId !== activeBranchId) continue;
      if (li.status === 'archived' || !allowedLocIds.has(li.locationId)) continue;
      let locMap = byProduct.get(li.productId);
      if (locMap?.has(li.locationId)) continue;
      const loc = branchLocations.find((l) => l.locationId === li.locationId);
      const queuedQty = getQueuedQtyForLocation(li.productId, li.locationId);
      const baseAvail = Number(li.availableQuantity ?? li.quantityOnHand ?? 0);
      if (!locMap) {
        locMap = new Map();
        byProduct.set(li.productId, locMap);
      }
      locMap.set(li.locationId, {
        inventoryId: `${activeBranchId}_${li.productId}`,
        organizationId: li.organizationId,
        branchId: activeBranchId,
        productId: li.productId,
        quantityAvailable: roundStockQty(Math.max(0, baseAvail - queuedQty), 4),
        reorderLevel: li.reorderLevel ?? 0,
        costPriceMinor: li.costPriceMinor ?? 0,
        sellingPriceMinor: li.sellingPriceMinor ?? 0,
        storageLocation: li.binLabel || loc?.name,
        updatedAt: li.updatedAt,
      });
    }

    return byProduct;
  }, [effectiveBranchInventory, effectiveLocationInventory, activeBranchId, branchLocations, getQueuedQtyForLocation]);

  const getProductLocationOptions = useCallback(
    (productId: string) => {
      const locMap = perLocationInventoryMap.get(productId);
      if (!locMap || locMap.size === 0) return [];
      const rows = branchLocations
        .map((loc) => {
          const inv = locMap.get(loc.locationId);
          return inv ? { location: loc, inv, availQty: inv.quantityAvailable } : null;
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      rows.sort((a, b) => {
        const aInStock = a.availQty > 0 ? 1 : 0;
        const bInStock = b.availQty > 0 ? 1 : 0;
        if (aInStock !== bInStock) return bInStock - aInStock;
        const aTermDefault = a.location.locationId === defaultSellingLocation?.locationId ? 1 : 0;
        const bTermDefault = b.location.locationId === defaultSellingLocation?.locationId ? 1 : 0;
        if (aTermDefault !== bTermDefault) return bTermDefault - aTermDefault;
        if (b.availQty !== a.availQty) return b.availQty - a.availQty;
        return a.location.name.localeCompare(b.location.name);
      });
      return rows;
    },
    [perLocationInventoryMap, branchLocations, defaultSellingLocation]
  );

  const resolveTargetLocationForProduct = useCallback(
    (product: Product, explicitLocationId?: string) => {
      if (!isAllLocationsMode) return activeSellingLocation;
      if (explicitLocationId) {
        const match = branchLocations.find((l) => l.locationId === explicitLocationId);
        if (match) return match;
      }
      const norm = normalizeProduct(product);
      if (!norm.trackInventory) return defaultSellingLocation;
      const options = getProductLocationOptions(product.productId);
      const inStock = options.find((o) => o.availQty > 0);
      return inStock?.location || options[0]?.location || defaultSellingLocation;
    },
    [isAllLocationsMode, activeSellingLocation, branchLocations, getProductLocationOptions, defaultSellingLocation]
  );

  const inventoryByProduct = useMemo(() => {
    const map = new Map<string, (typeof branchInventory)[number]>();

    if (isAllLocationsMode) {
      for (const [productId, locMap] of perLocationInventoryMap.entries()) {
        const options = branchLocations
          .map((loc) => locMap.get(loc.locationId))
          .filter((x): x is (typeof branchInventory)[number] => Boolean(x));
        if (options.length === 0) continue;
        const primary =
          (defaultSellingLocation && locMap.get(defaultSellingLocation.locationId)) || options[0];
        const totalAvail = roundStockQty(
          options.reduce((sum, item) => sum + Math.max(0, Number(item.quantityAvailable || 0)), 0),
          4
        );
        map.set(productId, {
          ...primary,
          quantityAvailable: totalAvail,
        });
      }
      return map;
    }

    if (activeSellingLocation) {
      for (const [productId, locMap] of perLocationInventoryMap.entries()) {
        const entry = locMap.get(activeSellingLocation.locationId);
        if (entry) map.set(productId, entry);
      }
      return map;
    }

    for (const inv of effectiveBranchInventory) {
      if (inv.branchId !== activeBranchId) continue;
      const queuedQty = getQueuedQtyForLocation(inv.productId, '');
      map.set(inv.productId, {
        ...inv,
        quantityAvailable: roundStockQty(Math.max(0, inv.quantityAvailable - queuedQty), 4),
      });
    }
    return map;
  }, [
    isAllLocationsMode,
    perLocationInventoryMap,
    branchLocations,
    defaultSellingLocation,
    activeSellingLocation,
    effectiveBranchInventory,
    activeBranchId,
    getQueuedQtyForLocation,
  ]);

  const adjustedBranchInventoryList = useMemo(
    () => Array.from(inventoryByProduct.values()),
    [inventoryByProduct]
  );

  const saleBomByProductId = useMemo(() => {
    const map = new Map<string, ManufacturingBom>();
    for (const bom of manufacturingBoms) {
      if (bom.status !== 'active' || bom.workflowType !== 'sale_deduction') continue;
      const existing = map.get(bom.outputProductId);
      if (!existing || bom.isDefault || (bom.version || 1) > (existing.version || 1)) {
        map.set(bom.outputProductId, bom);
      }
    }
    return map;
  }, [manufacturingBoms]);

  const getProductAvailabilityForLocation = useCallback(
    (product: Product, locId?: string) => {
      const norm = normalizeProduct(product);
      const inv = locId
        ? perLocationInventoryMap.get(product.productId)?.get(locId)
        : inventoryByProduct.get(product.productId);
      const saleBom = saleBomByProductId.get(product.productId);
      const invList = locId
        ? Array.from(perLocationInventoryMap.entries())
            .map(([, locMap]) => locMap.get(locId))
            .filter((x): x is (typeof branchInventory)[number] => Boolean(x))
        : adjustedBranchInventoryList;

      if (saleBom) {
        const stats = computeBomCostAndAvailability({
          bom: saleBom,
          products: effectiveProducts,
          branchInventory: invList,
          branchId: activeBranchId,
        });
        return {
          hasRecord: true,
          trackStock: true,
          availableBaseQty: stats.maxUnitsAvailable,
          reorderLevel: inv?.reorderLevel ?? product.minimumStock ?? 0,
          unitCostBaseMinor: inv?.costPriceMinor ?? product.costPriceMinor ?? stats.estimatedUnitCostMinor,
          sourceType: 'bom' as const,
          detailLabel: stats.missingIngredients.length > 0 ? 'Missing BOM component' : undefined,
        };
      }

      if (
        product.isBundle &&
        product.bundleItems &&
        product.bundleItems.length > 0 &&
        product.bundleDeductionMode !== 'assembled_stock'
      ) {
        const stats = computeBundleCostMarginAndAvailability({
          bundleProduct: product,
          products: effectiveProducts,
          branchInventory: invList,
          branchId: activeBranchId,
        });
        return {
          hasRecord: true,
          trackStock: true,
          availableBaseQty: stats.maxBundlesAvailable,
          reorderLevel: inv?.reorderLevel ?? product.minimumStock ?? 0,
          unitCostBaseMinor: stats.totalComponentCostMinor || inv?.costPriceMinor || product.costPriceMinor || 0,
          sourceType: 'bundle' as const,
          detailLabel: stats.shortfalls.length > 0 ? 'Missing kit item' : undefined,
        };
      }

      if (!norm.trackInventory) {
        return {
          hasRecord: true,
          trackStock: false,
          availableBaseQty: Number.POSITIVE_INFINITY,
          reorderLevel: 0,
          unitCostBaseMinor: inv?.costPriceMinor ?? product.costPriceMinor ?? 0,
          sourceType: 'service' as const,
          detailLabel: undefined,
        };
      }

      return {
        hasRecord: Boolean(inv),
        trackStock: true,
        availableBaseQty: inv?.quantityAvailable ?? 0,
        reorderLevel: inv?.reorderLevel ?? product.minimumStock ?? 0,
        unitCostBaseMinor: inv?.costPriceMinor ?? product.costPriceMinor ?? 0,
        sourceType: 'standard' as const,
        detailLabel: undefined,
      };
    },
    [
      perLocationInventoryMap,
      inventoryByProduct,
      saleBomByProductId,
      effectiveProducts,
      adjustedBranchInventoryList,
      activeBranchId,
    ]
  );

  const getProductAvailability = useCallback(
    (product: Product) => getProductAvailabilityForLocation(product),
    [getProductAvailabilityForLocation]
  );

  const branchProducts = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return effectiveProducts.filter((p) => {
      if (!isProductAvailableAtBranch(p, activeBranchId)) return false;
      if (!normalizeProduct(p).canSell) return false;
      if (selectedCategory !== 'all' && p.categoryId !== selectedCategory) return false;
      if (onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode)) {
        const avail = getProductAvailability(p);
        if (avail.trackStock && (!avail.hasRecord || avail.availableBaseQty <= 0)) {
          return false;
        }
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.units || []).some((u) => u.isActive !== false && u.barcode && u.barcode.toLowerCase().includes(q))
      );
    });
  }, [
    effectiveProducts,
    activeBranchId,
    selectedCategory,
    deferredSearch,
    onlyStockedAtLocation,
    activeSellingLocation,
    isAllLocationsMode,
    getProductAvailability,
  ]);

  const highlightCartProduct = useCallback((lineKey: string) => {
    setHighlightedProductId(lineKey);
    window.setTimeout(() => {
      setHighlightedProductId((prev) => (prev === lineKey ? null : prev));
    }, 1400);
  }, []);

  const addProductToCart = useCallback(
    (
      product: Product,
      quantityToAdd = 1,
      explicitUnit?: ProductUnitConfig | null,
      explicitLocationId?: string
    ): { ok: boolean; reason?: string; unitCode?: string; unitPriceMinor?: number } => {
      const norm = normalizeProduct(product);
      if (!norm.canSell) {
        const reason = `${product.name} is classified as ${ITEM_CLASSIFICATION_LABELS[norm.itemType]} and cannot be sold on POS.`;
        notify('error', 'Non-Sellable Item', reason);
        return { ok: false, reason };
      }

      const targetLoc = resolveTargetLocationForProduct(product, explicitLocationId);
      const targetLocId = targetLoc?.locationId;
      const targetLocName = targetLoc?.name;
      const inv = targetLocId
        ? perLocationInventoryMap.get(product.productId)?.get(targetLocId)
        : inventoryByProduct.get(product.productId);
      const avail = targetLocId
        ? getProductAvailabilityForLocation(product, targetLocId)
        : getProductAvailability(product);
      const locAllowNegative = isAllowNegativeForLocation(targetLocId);

      if (avail.trackStock && !avail.hasRecord) {
        const locationLabel =
          targetLocName || (isAllLocationsMode ? 'your sellable locations' : activeBranch?.branchName || 'this location');
        const reason = `${product.name} is not stocked or is archived at ${locationLabel}.`;
        notify('error', 'Not Stocked Here', reason);
        return { ok: false, reason };
      }

      const unitCfg = resolveUnitConfigForProduct(
        product,
        explicitUnit?.unitCode,
        activeBranchId,
        inv || null
      );
      if (!unitCfg.allowSelling || !unitCfg.isActive) {
        const reason = `Unit ${unitCfg.unitCode} is disabled for POS selling.`;
        notify('error', 'Selling Unit Disabled', reason);
        return { ok: false, reason };
      }

      const lineKey = targetLocId
        ? `${product.productId}::${unitCfg.unitCode}::${targetLocId}`
        : `${product.productId}::${unitCfg.unitCode}`;
      const currentCart = cartRef.current;
      const existing = currentCart.find((c) => c.lineKey === lineKey);
      const minQty = unitCfg.minSellQty && unitCfg.minSellQty > 0 ? unitCfg.minSellQty : 1;
      const addQty = existing ? quantityToAdd : Math.max(quantityToAdd, minQty);
      const nextLineQty = roundStockQty((existing?.quantity || 0) + addQty, norm.allowDecimalQty ? 4 : 0);

      const otherLinesBaseQty = currentCart
        .filter(
          (c) =>
            c.product.productId === product.productId &&
            (c.locationId || '') === (targetLocId || '') &&
            c.lineKey !== lineKey
        )
        .reduce((s, c) => s + c.quantity * c.conversionFactor, 0);
      const nextTotalBaseQty = roundStockQty(otherLinesBaseQty + nextLineQty * unitCfg.conversionFactor, 4);

      if (avail.trackStock && !locAllowNegative && nextTotalBaseQty > avail.availableBaseQty) {
        const reason = `Only ${avail.availableBaseQty} ${norm.baseUnit} of ${product.name} available at ${targetLocName || 'this location'} (requested ${nextTotalBaseQty} ${norm.baseUnit}).`;
        notify('error', 'Insufficient Stock', reason);
        return { ok: false, reason };
      }

      const unitPriceMinor = getUnitPriceForTier(product, inv, priceTier, unitCfg);
      const costPriceMinor = Math.round(avail.unitCostBaseMinor * unitCfg.conversionFactor);
      const nextCart = existing
        ? currentCart.map((c) =>
            c.lineKey === lineKey
              ? {
                  ...c,
                  quantity: nextLineQty,
                  unitPriceMinor,
                  costPriceMinor,
                  locationId: targetLocId,
                  locationName: targetLocName,
                  availableStock: avail.availableBaseQty,
                  trackStock: avail.trackStock,
                }
              : c
          )
        : [
            ...currentCart,
            {
              lineKey,
              product,
              locationId: targetLocId,
              locationName: targetLocName,
              unitCode: unitCfg.unitCode,
              unitName: unitCfg.unitName,
              conversionFactor: unitCfg.conversionFactor,
              minSellQty: minQty,
              quantity: addQty,
              unitPriceMinor,
              costPriceMinor,
              discountMinor: 0,
              availableStock: avail.availableBaseQty,
              trackStock: avail.trackStock,
            },
          ];

      cartRef.current = nextCart;
      setCart(nextCart);

      highlightCartProduct(lineKey);
      return { ok: true, unitCode: unitCfg.unitCode, unitPriceMinor };
    },
    [
      resolveTargetLocationForProduct,
      perLocationInventoryMap,
      inventoryByProduct,
      getProductAvailabilityForLocation,
      getProductAvailability,
      isAllowNegativeForLocation,
      isAllLocationsMode,
      activeBranch,
      activeBranchId,
      notify,
      highlightCartProduct,
      getUnitPriceForTier,
      priceTier,
    ]
  );

  const processScannedCode = useCallback(
    (rawInput: string): boolean => {
      const { code, quantity } = parseScanInput(rawInput, scannerConfig);
      if (!code) return false;

      const scanMatch = resolveBarcodeOrSkuWithUnit(effectiveProducts, activeBranchId, code, {
        sellableOnly: true,
      });

      if (!scanMatch) {
        if (soundEnabled) playScannerTone('error');
        const message = `No active sellable branch product matches "${code}".`;
        setLastScan({
          status: 'error',
          code,
          message,
          timestamp: Date.now(),
        });
        notify('error', 'Barcode Not Found', message);
        return false;
      }

      const matched = scanMatch.product;
      const result = addProductToCart(matched, quantity, scanMatch.matchedUnit);
      if (!result.ok) {
        if (soundEnabled) playScannerTone('error');
        setLastScan({
          status: 'error',
          code,
          message: result.reason || 'Unable to add scanned product.',
          timestamp: Date.now(),
        });
        return false;
      }

      if (soundEnabled) playScannerTone('success');
      const unitCode = result.unitCode || scanMatch.matchedUnit?.unitCode || matched.baseUnit || matched.unit || 'PCS';
      const unitPrice = result.unitPriceMinor ?? matched.sellingPriceMinor;
      setLastScan({
        status: 'success',
        code: scanMatch.matchedUnit?.barcode || matched.barcode || matched.sku,
        message: `Added ${matched.name} (${quantity} ${unitCode} · ${formatMoney(Math.round(unitPrice * quantity), sym)})`,
        timestamp: Date.now(),
      });
      return true;
    },
    [
      scannerConfig,
      effectiveProducts,
      activeBranchId,
      soundEnabled,
      addProductToCart,
      notify,
      sym,
    ]
  );

  const processScannedCodeRef = useRef(processScannedCode);
  processScannedCodeRef.current = processScannedCode;

  const anyModalOpen =
    showPayment ||
    showNewCustomer ||
    showCameraScanner ||
    showScannerConfig ||
    showHoldModal ||
    showHeldOrders ||
    showRecentReceipts ||
    showShiftDrawer ||
    Boolean(pinModalContext) ||
    Boolean(receiptSale);

  const openPaymentModalRef = useRef<() => void>(() => {});
  const confirmPaymentFromShortcutRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!confirmClearCart) return;
    const t = window.setTimeout(() => setConfirmClearCart(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmClearCart]);

  // Global Hardware Keyboard-Wedge Scanner Listener + F2/F4/F8/F9/Ctrl+Enter/Esc shortcuts
  useEffect(() => {
    let buffer = '';
    let lastKeyAt = 0;
    let idleTimer: number | null = null;

    const clearIdleTimer = () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        setMobileTab('catalog');
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
        return;
      }

      if (e.key === 'F4') {
        e.preventDefault();
        setMobileTab('catalog');
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && showPayment) {
        e.preventDefault();
        confirmPaymentFromShortcutRef.current();
        return;
      }

      if (e.key === 'Escape' && anyModalOpen) {
        e.preventDefault();
        clearIdleTimer();
        setShowPayment(false);
        setShowNewCustomer(false);
        setShowCameraScanner(false);
        setShowScannerConfig(false);
        setShowHoldModal(false);
        setShowHeldOrders(false);
        setShowRecentReceipts(false);
        setShowShiftDrawer(false);
        return;
      }

      if (e.key === 'F8' && !anyModalOpen && cartRef.current.length > 0) {
        e.preventDefault();
        setShowHoldModal(true);
        return;
      }

      if (e.key === 'F9' && !anyModalOpen && cartRef.current.length > 0) {
        e.preventDefault();
        openPaymentModalRef.current();
        return;
      }

      if (!wedgeEnabled || anyModalOpen) {
        clearIdleTimer();
        return;
      }

      const target = e.target as HTMLElement | null;
      const isBarcodeField = target === barcodeInputRef.current;
      const isOtherInput =
        target &&
        !isBarcodeField &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isOtherInput) {
        clearIdleTimer();
        buffer = '';
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const now = Date.now();
      if (now - lastKeyAt > scannerConfig.interKeyDelayMs) {
        buffer = '';
      }
      lastKeyAt = now;

      const isTerminatorKey =
        (scannerConfig.terminatorKey === 'enter_or_tab' &&
          (e.key === 'Enter' || e.key === 'Tab')) ||
        (scannerConfig.terminatorKey === 'enter' && e.key === 'Enter') ||
        (scannerConfig.terminatorKey === 'tab' && e.key === 'Tab');

      if (isTerminatorKey) {
        clearIdleTimer();
        if (!isBarcodeField && buffer.length >= scannerConfig.minScanLength) {
          e.preventDefault();
          const scanned = buffer;
          buffer = '';
          processScannedCodeRef.current(scanned);
        } else {
          buffer = '';
        }
        return;
      }

      if (e.key.length === 1 && !isBarcodeField) {
        buffer += e.key;
        if (buffer.length > 64) {
          buffer = buffer.slice(-64);
        }
        clearIdleTimer();
        if (scannerConfig.autoSubmitDelayMs > 0) {
          idleTimer = window.setTimeout(() => {
            if (buffer.length >= scannerConfig.minScanLength) {
              const scanned = buffer;
              buffer = '';
              processScannedCodeRef.current(scanned);
            } else {
              buffer = '';
            }
            idleTimer = null;
          }, scannerConfig.autoSubmitDelayMs);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearIdleTimer();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    wedgeEnabled,
    anyModalOpen,
    showPayment,
    scannerConfig.interKeyDelayMs,
    scannerConfig.terminatorKey,
    scannerConfig.minScanLength,
    scannerConfig.autoSubmitDelayMs,
  ]);

  // Idle auto-flush when scanner is configured for no terminator key and barcode input is focused
  useEffect(() => {
    if (
      anyModalOpen ||
      !wedgeEnabled ||
      scannerConfig.terminatorKey !== 'idle_only' ||
      scannerConfig.autoSubmitDelayMs <= 0
    ) {
      return;
    }
    const trimmed = barcodeInput.trim();
    if (trimmed.length < scannerConfig.minScanLength) return;

    const timer = window.setTimeout(() => {
      const added = processScannedCodeRef.current(trimmed);
      if (added) {
        setBarcodeInput('');
      }
    }, scannerConfig.autoSubmitDelayMs);

    return () => window.clearTimeout(timer);
  }, [
    barcodeInput,
    anyModalOpen,
    wedgeEnabled,
    scannerConfig.terminatorKey,
    scannerConfig.autoSubmitDelayMs,
    scannerConfig.minScanLength,
  ]);

  // Initial focus on barcode field when entering POS terminal
  useEffect(() => {
    if (scannerConfig.autoFocusAfterScan) {
      barcodeInputRef.current?.focus();
    }
  }, [activeBranchId, scannerConfig.autoFocusAfterScan]);

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeInput.trim()) return;
    const added = processScannedCode(barcodeInput);
    if (added) {
      setBarcodeInput('');
    }
    if (scannerConfig.autoFocusAfterScan) {
      barcodeInputRef.current?.focus();
    }
  };

  const updateCartQty = (lineKey: string, delta: number) => {
    setCart((prev) => {
      const target = prev.find((c) => c.lineKey === lineKey);
      if (!target) return prev;
      const norm = normalizeProduct(target.product);
      const next = roundStockQty(target.quantity + delta, norm.allowDecimalQty ? 4 : 0);
      if (next <= 0) {
        return prev.filter((c) => c.lineKey !== lineKey);
      }
      if (next < target.minSellQty) {
        notify('info', 'Minimum Quantity', `Minimum selling quantity for ${target.unitCode} is ${target.minSellQty}.`);
        return prev;
      }
      const otherBase = prev
        .filter(
          (c) =>
            c.product.productId === target.product.productId &&
            (c.locationId || '') === (target.locationId || '') &&
            c.lineKey !== lineKey
        )
        .reduce((s, c) => s + c.quantity * c.conversionFactor, 0);
      const totalBaseNeeded = roundStockQty(otherBase + next * target.conversionFactor, 4);
      const locAllowNegative = isAllowNegativeForLocation(target.locationId);
      if (target.trackStock && !locAllowNegative && totalBaseNeeded > target.availableStock) {
        notify(
          'error',
          'Stock Limit Reached',
          `Only ${target.availableStock} ${norm.baseUnit} available at ${target.locationName || 'this location'}.`
        );
        return prev;
      }
      return prev.map((c) => (c.lineKey === lineKey ? { ...c, quantity: next } : c));
    });
  };

  const setCartLineQty = (lineKey: string, rawQtyStr: string) => {
    const parsed = Number.parseFloat(rawQtyStr);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    setCart((prev) =>
      prev.map((c) => {
        if (c.lineKey !== lineKey) return c;
        const norm = normalizeProduct(c.product);
        const safeQty = norm.allowDecimalQty ? roundStockQty(parsed, 4) : Math.max(1, Math.round(parsed));
        if (safeQty < c.minSellQty) return c;
        const otherBase = prev
          .filter(
            (x) =>
              x.product.productId === c.product.productId &&
              (x.locationId || '') === (c.locationId || '') &&
              x.lineKey !== lineKey
          )
          .reduce((s, x) => s + x.quantity * x.conversionFactor, 0);
        const totalBaseNeeded = roundStockQty(otherBase + safeQty * c.conversionFactor, 4);
        const locAllowNegative = isAllowNegativeForLocation(c.locationId);
        if (c.trackStock && !locAllowNegative && totalBaseNeeded > c.availableStock) {
          const maxLineQty = Math.max(
            0,
            roundStockQty((c.availableStock - otherBase) / c.conversionFactor, norm.allowDecimalQty ? 4 : 0)
          );
          notify(
            'error',
            'Stock Limit Reached',
            `Only ${c.availableStock} ${norm.baseUnit} available at ${c.locationName || 'this location'}.`
          );
          return { ...c, quantity: norm.allowDecimalQty ? maxLineQty : Math.max(1, Math.floor(maxLineQty)) };
        }
        return { ...c, quantity: safeQty };
      })
    );
  };

  const changeCartLineUnit = (lineKey: string, nextUnitCode: string) => {
    setCart((prev) => {
      const target = prev.find((c) => c.lineKey === lineKey);
      if (!target) return prev;
      const norm = normalizeProduct(target.product);
      const inv = target.locationId
        ? perLocationInventoryMap.get(target.product.productId)?.get(target.locationId)
        : inventoryByProduct.get(target.product.productId);
      const avail = target.locationId
        ? getProductAvailabilityForLocation(target.product, target.locationId)
        : getProductAvailability(target.product);
      const unitCfg = resolveUnitConfigForProduct(
        target.product,
        nextUnitCode,
        activeBranchId,
        inv || null
      );
      const nextLineKey = target.locationId
        ? `${target.product.productId}::${unitCfg.unitCode}::${target.locationId}`
        : `${target.product.productId}::${unitCfg.unitCode}`;
      const minQty = unitCfg.minSellQty && unitCfg.minSellQty > 0 ? unitCfg.minSellQty : 1;
      const nextQty = Math.max(target.quantity, minQty);

      const otherBase = prev
        .filter(
          (c) =>
            c.product.productId === target.product.productId &&
            (c.locationId || '') === (target.locationId || '') &&
            c.lineKey !== lineKey &&
            c.lineKey !== nextLineKey
        )
        .reduce((s, c) => s + c.quantity * c.conversionFactor, 0);
      const existingTarget = nextLineKey !== lineKey ? prev.find((c) => c.lineKey === nextLineKey) : undefined;
      const mergedQty = roundStockQty((existingTarget?.quantity || 0) + nextQty, norm.allowDecimalQty ? 4 : 0);
      const totalBaseNeeded = roundStockQty(otherBase + mergedQty * unitCfg.conversionFactor, 4);
      const locAllowNegative = isAllowNegativeForLocation(target.locationId);

      if (avail.trackStock && !locAllowNegative && totalBaseNeeded > avail.availableBaseQty) {
        notify(
          'error',
          'Insufficient Stock for Unit',
          `Switching to ${unitCfg.unitCode} (${unitCfg.conversionFactor} ${norm.baseUnit}) requires ${totalBaseNeeded} ${norm.baseUnit}, but only ${avail.availableBaseQty} ${norm.baseUnit} is available at ${target.locationName || 'this location'}.`
        );
        return prev;
      }

      const nextPrice = getUnitPriceForTier(target.product, inv, priceTier, unitCfg);
      const nextCost = Math.round(avail.unitCostBaseMinor * unitCfg.conversionFactor);

      const updated: CartLine = {
        ...target,
        lineKey: nextLineKey,
        unitCode: unitCfg.unitCode,
        unitName: unitCfg.unitName,
        conversionFactor: unitCfg.conversionFactor,
        minSellQty: minQty,
        quantity: mergedQty,
        unitPriceMinor: nextPrice,
        costPriceMinor: nextCost,
        discountMinor: existingTarget ? target.discountMinor + existingTarget.discountMinor : target.discountMinor,
        availableStock: avail.availableBaseQty,
        trackStock: avail.trackStock,
      };

      if (existingTarget) {
        return prev
          .filter((c) => c.lineKey !== lineKey)
          .map((c) => (c.lineKey === nextLineKey ? updated : c));
      }
      return prev.map((c) => (c.lineKey === lineKey ? updated : c));
    });
  };

  const changeCartLineLocation = (lineKey: string, nextLocationId: string) => {
    const nextLoc = branchLocations.find((l) => l.locationId === nextLocationId);
    if (!nextLoc) return;
    setCart((prev) => {
      const target = prev.find((c) => c.lineKey === lineKey);
      if (!target || target.locationId === nextLocationId) return prev;
      const norm = normalizeProduct(target.product);
      const inv = perLocationInventoryMap.get(target.product.productId)?.get(nextLocationId);
      const avail = getProductAvailabilityForLocation(target.product, nextLocationId);
      const locAllowNegative = isAllowNegativeForLocation(nextLocationId);
      if (avail.trackStock && !avail.hasRecord) {
        notify(
          'error',
          'Not Stocked There',
          `${target.product.name} is not stocked or is archived at ${nextLoc.name}.`
        );
        return prev;
      }
      const nextLineKey = `${target.product.productId}::${target.unitCode}::${nextLocationId}`;
      const existingTarget = prev.find((c) => c.lineKey === nextLineKey);
      const otherBase = prev
        .filter(
          (c) =>
            c.product.productId === target.product.productId &&
            (c.locationId || '') === nextLocationId &&
            c.lineKey !== nextLineKey
        )
        .reduce((s, c) => s + c.quantity * c.conversionFactor, 0);
      const mergedQty = roundStockQty(
        (existingTarget?.quantity || 0) + target.quantity,
        norm.allowDecimalQty ? 4 : 0
      );
      const totalBaseNeeded = roundStockQty(otherBase + mergedQty * target.conversionFactor, 4);
      if (avail.trackStock && !locAllowNegative && totalBaseNeeded > avail.availableBaseQty) {
        notify(
          'error',
          'Insufficient Stock',
          `Only ${avail.availableBaseQty} ${norm.baseUnit} of ${target.product.name} available at ${nextLoc.name}.`
        );
        return prev;
      }
      const unitCfg = resolveUnitConfigForProduct(
        target.product,
        target.unitCode,
        activeBranchId,
        inv || null
      );
      const nextPrice = getUnitPriceForTier(target.product, inv, priceTier, unitCfg);
      const nextCost = Math.round(avail.unitCostBaseMinor * unitCfg.conversionFactor);
      const updated: CartLine = {
        ...target,
        lineKey: nextLineKey,
        locationId: nextLocationId,
        locationName: nextLoc.name,
        quantity: mergedQty,
        unitPriceMinor: nextPrice,
        costPriceMinor: nextCost,
        discountMinor: existingTarget
          ? target.discountMinor + existingTarget.discountMinor
          : target.discountMinor,
        availableStock: avail.availableBaseQty,
        trackStock: avail.trackStock,
      };
      if (existingTarget) {
        return prev
          .filter((c) => c.lineKey !== lineKey)
          .map((c) => (c.lineKey === nextLineKey ? updated : c));
      }
      return prev.map((c) => (c.lineKey === lineKey ? updated : c));
    });
  };

  const updateLineDiscount = (lineKey: string, discountStr: string) => {
    if (!canApplyDiscounts) return;
    const rawMinor = Math.max(0, toMinorUnits(discountStr));
    setCart((prev) =>
      prev.map((c) => {
        if (c.lineKey !== lineKey) return c;
        const maxAllowed = Math.round((c.unitPriceMinor * c.quantity * maxDiscountPct) / 100);
        return { ...c, discountMinor: Math.min(rawMinor, maxAllowed) };
      })
    );
  };

  const afterLineDiscountsMinor = useMemo(
    () =>
      cart.reduce((sum, c) => {
        const gross = Math.max(0, Math.round(c.unitPriceMinor * c.quantity));
        return sum + Math.max(0, gross - c.discountMinor);
      }, 0),
    [cart]
  );

  const maxOrderDiscountMinor = useMemo(() => {
    if (!canApplyDiscounts) return 0;
    return Math.round((afterLineDiscountsMinor * maxDiscountPct) / 100);
  }, [canApplyDiscounts, afterLineDiscountsMinor, maxDiscountPct]);

  const orderDiscountMinor = useMemo(() => {
    if (!canApplyDiscounts) return 0;
    const raw = Math.max(0, toMinorUnits(orderDiscountInput));
    return Math.min(raw, maxOrderDiscountMinor);
  }, [canApplyDiscounts, orderDiscountInput, maxOrderDiscountMinor]);

  const applyOrderDiscountPct = (pct: number) => {
    if (!canApplyDiscounts) return;
    const safePct = Math.min(Math.max(0, pct), maxDiscountPct);
    const amountMinor = Math.round((afterLineDiscountsMinor * safePct) / 100);
    setOrderDiscountInput(amountMinor > 0 ? fromMinorUnits(amountMinor).toFixed(2) : '0');
  };

  const promoEval = useMemo(() => {
    if (!appliedPromo) return null;
    return evaluatePromoDiscount({
      promo: appliedPromo,
      subtotalMinor: afterLineDiscountsMinor,
    });
  }, [appliedPromo, afterLineDiscountsMinor]);

  const appliedPromoDiscountMinor = promoEval?.valid ? promoEval.discountMinor : 0;

  const totals = useMemo(() => {
    return calculateOrderTotals(
      cart.map((c) => ({
        unitPriceMinor: c.unitPriceMinor,
        costPriceMinor: c.costPriceMinor,
        quantity: c.quantity,
        discountMinor: c.discountMinor,
        taxCategory: resolveProductTaxCategory(c.product, defaultTaxCategory),
      })),
      orderDiscountMinor + appliedPromoDiscountMinor,
      defaultTaxRateBps,
      taxIncludedInPrice
    );
  }, [
    cart,
    orderDiscountMinor,
    appliedPromoDiscountMinor,
    defaultTaxRateBps,
    defaultTaxCategory,
    taxIncludedInPrice,
  ]);

  const availableLoyaltyPoints = Math.max(0, selectedCustomer?.loyaltyPoints ?? 0);
  const reqLoyaltyPoints = useMemo(() => {
    if (!loyaltyCreditPlanEnabled || !selectedCustomer || loyaltyPointValueMinor <= 0) return 0;
    const raw = Math.max(0, Number.parseInt(loyaltyPointsInput || '0', 10) || 0);
    const maxRedeemableForTotal = Math.ceil(totals.totalMinor / loyaltyPointValueMinor);
    return Math.min(raw, availableLoyaltyPoints, maxRedeemableForTotal);
  }, [
    loyaltyCreditPlanEnabled,
    selectedCustomer,
    loyaltyPointValueMinor,
    loyaltyPointsInput,
    availableLoyaltyPoints,
    totals.totalMinor,
  ]);

  const loyaltyDiscountMinor = useMemo(() => {
    if (reqLoyaltyPoints <= 0 || loyaltyPointValueMinor <= 0) return 0;
    return Math.min(totals.totalMinor, reqLoyaltyPoints * loyaltyPointValueMinor);
  }, [reqLoyaltyPoints, loyaltyPointValueMinor, totals.totalMinor]);

  const netAfterLoyaltyMinor = Math.max(0, totals.totalMinor - loyaltyDiscountMinor);

  const availableStoreCreditMinor = Math.max(0, selectedCustomer?.storeCreditMinor ?? 0);
  const appliedStoreCreditMinor = useMemo(() => {
    if (!selectedCustomer || availableStoreCreditMinor <= 0) return 0;
    const raw = Math.max(0, toMinorUnits(storeCreditInput || '0'));
    return Math.min(raw, availableStoreCreditMinor, netAfterLoyaltyMinor);
  }, [selectedCustomer, availableStoreCreditMinor, storeCreditInput, netAfterLoyaltyMinor]);

  const netAfterStoreCreditMinor = Math.max(0, netAfterLoyaltyMinor - appliedStoreCreditMinor);

  const appliedGiftCardMinor = useMemo(() => {
    if (!appliedGiftCard) return 0;
    const bal = Math.max(0, Math.round(appliedGiftCard.currentBalanceMinor || 0));
    return Math.min(netAfterStoreCreditMinor, bal);
  }, [appliedGiftCard, netAfterStoreCreditMinor]);

  const netPayableDueMinor = Math.max(0, netAfterStoreCreditMinor - appliedGiftCardMinor);

  // One-click Quotation conversion into POS cart
  useEffect(() => {
    const stateObj = location.state as { loadQuotation?: Quotation } | null;
    const quote = stateObj?.loadQuotation;
    if (!quote || products.length === 0) return;

    const productMap = new Map(products.map((p) => [p.productId, p]));
    const loadedLines: CartLine[] = [];
    const warnings: string[] = [];

    for (const qItem of quote.items) {
      const prod = productMap.get(qItem.productId);
      if (!prod || !isProductAvailableAtBranch(prod, activeBranchId) || !normalizeProduct(prod).canSell) {
        warnings.push(`${qItem.productName} is unavailable at this branch`);
        continue;
      }
      const inv = inventoryByProduct.get(prod.productId);
      const avail = getProductAvailability(prod);
      if (avail.trackStock && !avail.hasRecord) {
        warnings.push(`${qItem.productName} is unstocked at this branch`);
        continue;
      }
      const unitCfg = resolveUnitConfigForProduct(prod, qItem.unitCode, activeBranchId, inv || null);
      const targetTier: PriceTier =
        quote.priceTier === 'wholesale' && wholesalePlanEnabled ? 'wholesale' : 'retail';
      const unitPriceMinor = getUnitPriceForTier(prod, inv, targetTier, unitCfg);
      const costPriceMinor = Math.round(avail.unitCostBaseMinor * unitCfg.conversionFactor);

      loadedLines.push({
        lineKey: `${prod.productId}::${unitCfg.unitCode}`,
        product: prod,
        unitCode: unitCfg.unitCode,
        unitName: unitCfg.unitName,
        conversionFactor: unitCfg.conversionFactor,
        minSellQty: unitCfg.minSellQty || 1,
        quantity: qItem.quantity,
        unitPriceMinor,
        costPriceMinor,
        discountMinor: qItem.discountMinor || 0,
        availableStock: avail.availableBaseQty,
        trackStock: avail.trackStock,
      });
    }

    skipNextCustomerTierResetRef.current = true;
    const nextTier: PriceTier =
      quote.priceTier === 'wholesale' && wholesalePlanEnabled ? 'wholesale' : 'retail';
    setPriceTier(nextTier);
    setSelectedCustomerId(quote.customerId || '');
    const lineDiscSum = loadedLines.reduce((s, l) => s + l.discountMinor, 0);
    const orderDisc = Math.max(0, (quote.discountMinor || 0) - lineDiscSum);
    setOrderDiscountInput(orderDisc > 0 ? fromMinorUnits(orderDisc).toFixed(2) : '0');
    setOrderNote(`Quote ${quote.quoteNumber}${quote.notes ? ` · ${quote.notes}` : ''}`.slice(0, 120));
    setCart(loadedLines);
    setActiveQuotationId(quote.quotationId);
    setActiveQuotationNumber(quote.quoteNumber);
    setAppliedPromo(null);
    setPromoCodeInput('');
    setAppliedGiftCard(null);
    setGiftCardInput('');
    setMobileTab('cart');
    navigate(location.pathname, { replace: true, state: null });

    if (warnings.length > 0) {
      notify('info', `Loaded Quote ${quote.quoteNumber}`, warnings.join('; '));
    } else {
      notify('success', `Loaded Quote ${quote.quoteNumber}`, `${loadedLines.length} item(s) ready for checkout.`);
    }
  }, [
    location.state,
    location.pathname,
    navigate,
    products,
    activeBranchId,
    inventoryByProduct,
    getProductAvailability,
    getUnitPriceForTier,
    wholesalePlanEnabled,
    notify,
  ]);

  // Live second-screen customer display broadcast
  const latestCustomerDisplayPayloadRef = useRef<CustomerDisplayPayload | null>(null);

  useEffect(() => {
    if (!organization?.organizationId || !activeBranchId) return;
    const orgId = organization.organizationId;
    const orgName = organization.businessName;
    const branchName = activeBranch?.branchName || 'POS Counter';

    let payload: CustomerDisplayPayload;
    if (receiptSale) {
      payload = {
        organizationId: orgId,
        branchId: activeBranchId,
        organizationName: orgName,
        branchName,
        currencySymbol: sym,
        logoUrl: organization.logoUrl,
        status: 'completed',
        customerName: receiptSale.customerName,
        transactionNumber: receiptSale.transactionNumber,
        items: receiptItems.map((it) => ({
          productId: it.productId,
          productName: it.productName,
          unitCode: it.unitCode,
          quantity: it.quantity,
          unitPriceMinor: it.unitPriceMinor,
          discountMinor: it.discountMinor,
          lineTotalMinor: it.lineTotalMinor,
        })),
        subtotalMinor: receiptSale.subtotalMinor,
        discountMinor: receiptSale.discountMinor,
        promoCode: receiptSale.promoCode,
        promoDiscountMinor: receiptSale.promoDiscountMinor,
        loyaltyDiscountMinor: receiptSale.loyaltyDiscountMinor,
        taxMinor: receiptSale.taxMinor,
        totalMinor: receiptSale.totalMinor,
        tenderedMinor: receiptSale.amountTenderedMinor,
        changeMinor: receiptSale.changeMinor,
        updatedAt: Date.now(),
      };
    } else if (cart.length > 0) {
      payload = {
        organizationId: orgId,
        branchId: activeBranchId,
        organizationName: orgName,
        branchName,
        currencySymbol: sym,
        logoUrl: organization.logoUrl,
        status: 'active_cart',
        customerName: selectedCustomer?.fullName,
        items: cart.map((c) => {
          const lineGross = Math.round(c.unitPriceMinor * c.quantity);
          return {
            productId: c.product.productId,
            productName: c.product.name,
            unitCode: c.unitCode,
            quantity: c.quantity,
            unitPriceMinor: c.unitPriceMinor,
            discountMinor: c.discountMinor,
            lineTotalMinor: Math.max(0, lineGross - c.discountMinor),
          };
        }),
        subtotalMinor: totals.subtotalMinor,
        discountMinor: Math.max(0, totals.discountMinor - appliedPromoDiscountMinor),
        promoCode: appliedPromoDiscountMinor > 0 ? appliedPromo?.code : undefined,
        promoDiscountMinor: appliedPromoDiscountMinor,
        loyaltyDiscountMinor,
        taxMinor: totals.taxMinor,
        totalMinor: netPayableDueMinor,
        updatedAt: Date.now(),
      };
    } else {
      payload = {
        organizationId: orgId,
        branchId: activeBranchId,
        organizationName: orgName,
        branchName,
        currencySymbol: sym,
        logoUrl: organization.logoUrl,
        status: 'idle',
        items: [],
        subtotalMinor: 0,
        discountMinor: 0,
        taxMinor: 0,
        totalMinor: 0,
        updatedAt: Date.now(),
      };
    }

    latestCustomerDisplayPayloadRef.current = payload;
    publishCustomerDisplayState(payload);
  }, [
    organization?.organizationId,
    organization?.businessName,
    organization?.logoUrl,
    activeBranchId,
    activeBranch?.branchName,
    sym,
    receiptSale,
    receiptItems,
    cart,
    selectedCustomer?.fullName,
    totals,
    appliedPromoDiscountMinor,
    appliedPromo?.code,
    loyaltyDiscountMinor,
    netPayableDueMinor,
  ]);

  useEffect(() => {
    if (!organization?.organizationId || !activeBranchId) return;
    return subscribeCustomerDisplaySyncRequests(
      organization.organizationId,
      activeBranchId,
      () => {
        const current = latestCustomerDisplayPayloadRef.current;
        if (current) {
          publishCustomerDisplayState(
            { ...current, updatedAt: Date.now() },
            { immediateServerSync: true }
          );
        }
      }
    );
  }, [organization?.organizationId, activeBranchId]);

  const handleApplyPromoCode = async () => {
    if (!organization) return;
    const raw = promoCodeInput.trim();
    if (!raw) return;
    setPromoValidating(true);
    try {
      const found = await lookupPromoCode(organization.organizationId, raw);
      if (!found) {
        notify('error', 'Promo Not Found', `No promo code matching "${raw.toUpperCase()}".`);
        return;
      }
      const res = evaluatePromoDiscount({
        promo: found,
        subtotalMinor: afterLineDiscountsMinor,
      });
      if (!res.valid) {
        notify('error', 'Promo Ineligible', res.reason || 'Promo code cannot be applied.');
        return;
      }
      setAppliedPromo(found);
      setPromoCodeInput(found.code);
      notify(
        'success',
        `Promo ${found.code} Applied`,
        `Saving ${formatMoney(res.discountMinor, sym)} on this order.`
      );
    } catch (err) {
      notify('error', 'Promo Check Failed', err instanceof Error ? err.message : 'Unable to check promo code.');
    } finally {
      setPromoValidating(false);
    }
  };

  const handleApplyGiftCard = async () => {
    if (!organization) return;
    const raw = giftCardInput.trim();
    if (!raw) return;
    setGiftCardValidating(true);
    try {
      const card = await lookupGiftCard(organization.organizationId, raw);
      if (!card) {
        notify('error', 'Gift Card Not Found', `No gift card matching "${raw.toUpperCase()}".`);
        return;
      }
      if (card.status !== 'active' || (card.currentBalanceMinor || 0) <= 0) {
        notify('error', 'Gift Card Inactive', `Card ${card.code} is ${card.status} (${formatMoney(card.currentBalanceMinor || 0, sym)}).`);
        return;
      }
      const todayKey = new Date().toISOString().slice(0, 10);
      if (card.expiryDate && todayKey > card.expiryDate) {
        notify('error', 'Gift Card Expired', `Card ${card.code} expired on ${card.expiryDate}.`);
        return;
      }
      setAppliedGiftCard(card);
      setGiftCardInput(card.code);
      notify(
        'success',
        `Gift Card ${card.code} Attached`,
        `Available balance: ${formatMoney(card.currentBalanceMinor, sym)}.`
      );
    } catch (err) {
      notify('error', 'Gift Card Check Failed', err instanceof Error ? err.message : 'Unable to validate gift card.');
    } finally {
      setGiftCardValidating(false);
    }
  };

  const openPaymentModal = useCallback(() => {
    if (cart.length === 0) return;
    if (entitlements && !entitlements.isOperational) return;
    setSplitPayments([
      {
        method: supportedMethods[0] || 'cash',
        amountStr: fromMinorUnits(netPayableDueMinor).toFixed(2),
        reference: '',
      },
    ]);
    setActiveSplitIdx(0);
    setShowPayment(true);
  }, [cart.length, entitlements, supportedMethods, netPayableDueMinor]);

  const openPaymentWithCash = useCallback(
    (amountMinor: number) => {
      if (cart.length === 0) return;
      if (entitlements && !entitlements.isOperational) return;
      setSplitPayments([
        {
          method: 'cash',
          amountStr: fromMinorUnits(amountMinor).toFixed(2),
          reference: '',
        },
      ]);
      setActiveSplitIdx(0);
      setShowPayment(true);
    },
    [cart.length, entitlements]
  );

  openPaymentModalRef.current = openPaymentModal;

  const totalTenderedMinor = useMemo(
    () => splitPayments.reduce((s, p) => s + Math.max(0, toMinorUnits(p.amountStr)), 0),
    [splitPayments]
  );

  const remainingDueMinor = Math.max(0, netPayableDueMinor - totalTenderedMinor);

  const creditShortfallMinor = allowCreditSale && selectedCustomer ? remainingDueMinor : 0;
  const customerPrevCreditBalanceMinor = Math.max(0, selectedCustomer?.creditBalanceMinor ?? 0);
  const customerCreditLimitMinor = Math.max(0, selectedCustomer?.creditLimitMinor ?? 0);
  const creditLimitExceeded =
    creditShortfallMinor > 0 &&
    (customerCreditLimitMinor === 0 ||
      customerPrevCreditBalanceMinor + creditShortfallMinor > customerCreditLimitMinor);
  const needsCreditOverride = creditLimitExceeded && !creditOverrideGranted;

  const quickCashSuggestionsMinor = useMemo(() => {
    const due = netPayableDueMinor;
    if (due <= 0) return [];
    const baseBillsMinor = [1000, 2000, 5000, 10000, 20000];
    const nextTenMinor = Math.ceil(due / 1000) * 1000;
    const nextFiftyMinor = Math.ceil(due / 5000) * 5000;
    const set = new Set<number>([due, nextTenMinor, nextFiftyMinor, ...baseBillsMinor.filter((b) => b >= due)]);
    return Array.from(set).sort((a, b) => a - b).slice(0, 5);
  }, [netPayableDueMinor]);

  const applyQuickTenderAmount = (amountMinor: number) => {
    setSplitPayments((prev) => {
      const targetIdx =
        prev[activeSplitIdx] !== undefined
          ? activeSplitIdx
          : Math.max(
              0,
              prev.findIndex((row) => row.method === 'cash')
            );
      return prev.map((row, idx) =>
        idx === targetIdx ? { ...row, amountStr: fromMinorUnits(amountMinor).toFixed(2) } : row
      );
    });
  };

  const handleParkOrder = (label: string, note: string) => {
    if (cart.length === 0 || !userProfile) return;
    const cust = customers.find((c) => c.customerId === selectedCustomerId);
    const parked: HeldOrderRecord = {
      holdId: makeId('hold'),
      referenceLabel: label,
      orderNote: note || undefined,
      customerId: selectedCustomerId,
      customerName: cust?.fullName,
      orderDiscountInput,
      cashierName: userProfile.fullName,
      createdAt: new Date().toISOString(),
      items: cart.map((c) => ({
        productId: c.product.productId,
        sku: c.product.sku,
        productName: c.product.name,
        unitCode: c.unitCode,
        unitName: c.unitName,
        conversionFactor: c.conversionFactor,
        quantity: c.quantity,
        unitPriceMinor: c.unitPriceMinor,
        discountMinor: c.discountMinor,
      })),
      itemCount: cart.reduce((s, c) => s + c.quantity, 0),
      totalMinor: totals.totalMinor,
    };
    persistHeldOrders([parked, ...heldOrders]);
    setCart([]);
    setOrderDiscountInput('0');
    setOrderNote('');
    setSelectedCustomerId('');
    setActiveQuotationId(null);
    setActiveQuotationNumber(null);
    setAppliedPromo(null);
    setPromoCodeInput('');
    setAppliedGiftCard(null);
    setGiftCardInput('');
    setShowHoldModal(false);
    notify('success', 'Order Parked', `"${parked.referenceLabel}" saved to Held Orders.`);
    window.setTimeout(() => barcodeInputRef.current?.focus(), 50);
  };

  const handleResumeHeldOrder = (order: HeldOrderRecord, mode: 'replace' | 'merge') => {
    const productMap = new Map(products.map((p) => [p.productId, p]));
    const nextLines: CartLine[] = mode === 'merge' ? [...cart] : [];
    const warnings: string[] = [];

    for (const heldItem of order.items) {
      const prod = productMap.get(heldItem.productId);
      const inv = inventoryByProduct.get(heldItem.productId);
      if (!prod || !isProductAvailableAtBranch(prod, activeBranchId) || !normalizeProduct(prod).canSell) {
        warnings.push(`${heldItem.productName} is no longer available at this branch`);
        continue;
      }
      const avail = getProductAvailability(prod);
      if (avail.trackStock && !avail.hasRecord) {
        warnings.push(`${heldItem.productName} is no longer stocked at this branch`);
        continue;
      }

      const unitCfg = resolveUnitConfigForProduct(prod, heldItem.unitCode, activeBranchId, inv || null);
      const lineKey = `${prod.productId}::${unitCfg.unitCode}`;
      const existingIdx = nextLines.findIndex((l) => l.lineKey === lineKey);
      const existingQty = existingIdx >= 0 ? nextLines[existingIdx].quantity : 0;
      let targetQty = existingQty + heldItem.quantity;

      const otherBase = nextLines
        .filter((l) => l.product.productId === prod.productId && l.lineKey !== lineKey)
        .reduce((s, l) => s + l.quantity * l.conversionFactor, 0);
      const maxAllowedUnitQty = avail.trackStock
        ? Math.max(0, roundStockQty((avail.availableBaseQty - otherBase) / unitCfg.conversionFactor, 4))
        : Number.POSITIVE_INFINITY;

      if (avail.trackStock && !allowNegative && targetQty > maxAllowedUnitQty) {
        targetQty = maxAllowedUnitQty;
        if (targetQty <= existingQty) {
          warnings.push(`${prod.name} has insufficient stock (${avail.availableBaseQty} left)`);
          continue;
        }
        warnings.push(`${prod.name} adjusted to ${targetQty} ${unitCfg.unitCode} available`);
      }

      const unitPriceMinor = getUnitPriceForTier(prod, inv, priceTier, unitCfg);
      const costPriceMinor = Math.round(avail.unitCostBaseMinor * unitCfg.conversionFactor);
      const maxLineDisc = Math.round((unitPriceMinor * targetQty * maxDiscountPct) / 100);
      const mergedDisc =
        existingIdx >= 0
          ? Math.min(nextLines[existingIdx].discountMinor + heldItem.discountMinor, maxLineDisc)
          : Math.min(heldItem.discountMinor, maxLineDisc);

      const lineObj: CartLine = {
        lineKey,
        product: prod,
        unitCode: unitCfg.unitCode,
        unitName: unitCfg.unitName,
        conversionFactor: unitCfg.conversionFactor,
        minSellQty: unitCfg.minSellQty || 1,
        quantity: targetQty,
        unitPriceMinor,
        costPriceMinor,
        discountMinor: mergedDisc,
        availableStock: avail.availableBaseQty,
        trackStock: avail.trackStock,
      };

      if (existingIdx >= 0) {
        nextLines[existingIdx] = lineObj;
      } else {
        nextLines.push(lineObj);
      }
    }

    setCart(nextLines);
    if (mode === 'replace') {
      setOrderDiscountInput(order.orderDiscountInput || '0');
      setOrderNote(order.orderNote || '');
      setSelectedCustomerId(order.customerId || '');
    } else if (!selectedCustomerId && order.customerId) {
      setSelectedCustomerId(order.customerId);
    }

    persistHeldOrders(heldOrders.filter((h) => h.holdId !== order.holdId));
    setShowHeldOrders(false);

    if (warnings.length > 0) {
      notify('info', 'Order Resumed With Adjustments', warnings.join('; '));
    } else {
      notify('success', 'Order Resumed', `Loaded "${order.referenceLabel}" into cart.`);
    }
    window.setTimeout(() => barcodeInputRef.current?.focus(), 50);
  };

  const handleOpenRecentReceipt = async (sale: Sale) => {
    if (!organization) return;
    setLoadingReprintId(sale.saleId);
    try {
      const items = await fetchSaleItems(sale.saleId, organization.organizationId);
      setReceiptSale(sale);
      setReceiptItems(items);
      setShowRecentReceipts(false);
    } catch (err) {
      notify(
        'error',
        'Could Not Load Receipt',
        err instanceof Error ? err.message : 'Failed to fetch receipt line items.'
      );
    } finally {
      setLoadingReprintId(null);
    }
  };

  const handleCompleteSale = async () => {
    if (!organization || !userProfile || !activeBranchId) return;
    const cust = customers.find((c) => c.customerId === selectedCustomerId);

    if (allowCreditSale && !cust) {
      notify('error', 'Customer Required', 'Select a registered customer to sell on credit.');
      return;
    }

    if (allowCreditSale && remainingDueMinor > 0 && !loyaltyCreditPlanEnabled) {
      notify('error', 'Upgrade Required', 'Customer credit sales require the Professional plan or higher.');
      return;
    }

    if (allowCreditSale && remainingDueMinor > 0 && !canCreditSaleRole && !creditOverrideGranted) {
      setPinModalContext({
        reason: 'credit_sale',
        title: 'Credit Sale Authorization Required',
        subtitle: `Enter Supervisor PIN to allow ${cust?.fullName || 'this customer'} to buy ${formatMoney(remainingDueMinor, sym)} on credit.`,
      });
      return;
    }

    let resolvedOverrideApprovedBy = overrideApprovedBy;
    if (needsCreditOverride) {
      if (canBypassLimitsDirectly) {
        resolvedOverrideApprovedBy =
          resolvedOverrideApprovedBy || `Direct Override (${userProfile.fullName})`;
        setCreditOverrideGranted(true);
        setOverrideApprovedBy(resolvedOverrideApprovedBy);
      } else {
        setPinModalContext({
          reason: 'credit',
          title: 'Credit Limit Override Required',
          subtitle: `Customer credit limit is ${formatMoney(customerCreditLimitMinor, sym)}. Enter Supervisor PIN to allow ${formatMoney(creditShortfallMinor, sym)} credit.`,
        });
        return;
      }
    }

    if (!allowCreditSale && totalTenderedMinor < netPayableDueMinor) {
      notify('error', 'Insufficient Payment', 'Tendered amount is less than payable total.');
      return;
    }

    const payments: PosPaymentSplit[] = splitPayments
      .map((p) => ({
        method: p.method,
        amountMinor: Math.max(0, toMinorUnits(p.amountStr)),
        reference: p.reference.trim() || undefined,
      }))
      .filter((p) => p.amountMinor > 0);

    const includesCash = payments.some((p) => p.method === 'cash');
    if (includesCash && !activeCashSession) {
      notify(
        'error',
        'Open Cash Register Required',
        'Please open a Cash Register shift before accepting cash payments.'
      );
      return;
    }

    const usesOnlineOnlyFeatures =
      priceTier === 'wholesale' ||
      reqLoyaltyPoints > 0 ||
      appliedStoreCreditMinor > 0 ||
      allowCreditSale ||
      Boolean(appliedPromo && appliedPromoDiscountMinor > 0) ||
      Boolean(appliedGiftCard && appliedGiftCardMinor > 0) ||
      Boolean(activeQuotationId);

    const cartDistinctLocIds = Array.from(
      new Set(cart.map((c) => c.locationId).filter((id): id is string => Boolean(id)))
    );
    const saleHeaderLocationId =
      cartDistinctLocIds.length === 1
        ? cartDistinctLocIds[0]
        : cartDistinctLocIds.length > 1
          ? undefined
          : activeSellingLocation?.locationId;
    const saleHeaderLocationName =
      cartDistinctLocIds.length > 1
        ? `Multiple: ${cartDistinctLocIds
            .map((id) => branchLocations.find((l) => l.locationId === id)?.name || id)
            .join(', ')}`.slice(0, 160)
        : cartDistinctLocIds.length === 1
          ? branchLocations.find((l) => l.locationId === cartDistinctLocIds[0])?.name ||
            activeSellingLocation?.name
          : activeSellingLocation?.name;

    const queueSaleLocallyAndPrint = (custName?: string, custId?: string) => {
      const queueId = makeId('off');
      const provisionalNumber = `OFF-${Date.now().toString(36).toUpperCase()}`;
      const offlineSaleId = makeId('sale_off');
      const queuedAtIso = new Date().toISOString();

      const nextQueue = enqueueOfflineSale({
        queueId,
        idempotencyKey,
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        locationId: saleHeaderLocationId,
        locationName: saleHeaderLocationName,
        terminalId: selectedTerminal?.terminalId,
        cashierId: userProfile.uid,
        cashierName: userProfile.fullName,
        cashSessionId: activeCashSession?.sessionId,
        customerId: custId,
        customerName: custName,
        taxIncludedInPrice,
        ...(restaurantOrderDetailsActive ? { orderType, tableNumber: tableNumber.trim() || undefined } : {}),
        ...(orderNote.trim() ? { orderNote: orderNote.trim() } : {}),
        lines: cart.map((c) => ({
          productId: c.product.productId,
          productName: c.product.name,
          sku: c.product.sku,
          locationId: c.locationId,
          locationName: c.locationName,
          unitCode: c.unitCode,
          unitName: c.unitName,
          conversionFactor: c.conversionFactor,
          quantity: c.quantity,
          unitPriceMinor: c.unitPriceMinor,
          costPriceMinor: c.costPriceMinor,
          discountMinor: c.discountMinor,
          taxRateBps:
            resolveProductTaxCategory(c.product, defaultTaxCategory) === 'standard'
              ? defaultTaxRateBps
              : 0,
          ...(c.itemNote?.trim() ? { itemNote: c.itemNote.trim().slice(0, 240) } : {}),
          ...(c.product.prepLocationId ? { prepLocationId: c.product.prepLocationId } : {}),
        })),
        cartDiscountMinor: orderDiscountMinor,
        payments: payments.filter(
          (p): p is { method: SinglePaymentMethod; amountMinor: number; reference?: string } =>
            p.method !== 'store_credit'
        ),
        totalMinor: totals.totalMinor,
        createdAtIso: queuedAtIso,
        syncStatus: 'pending',
      });

      if (activeCashSession?.sessionId) {
        const sessionQueuedCount = nextQueue.filter(
          (item) => item.cashSessionId === activeCashSession.sessionId
        ).length;
        void syncCashSessionOfflineMarker({
          sessionId: activeCashSession.sessionId,
          pendingCount: sessionQueuedCount,
        });
      }

      const provisionalItems: SaleItem[] = cart.map((c) => {
        const lineCalc = calculateLineAmounts(
          {
            unitPriceMinor: c.unitPriceMinor,
            costPriceMinor: c.costPriceMinor,
            quantity: c.quantity,
            discountMinor: c.discountMinor,
            taxCategory: resolveProductTaxCategory(c.product, defaultTaxCategory),
          },
          defaultTaxRateBps,
          taxIncludedInPrice
        );
        return {
          itemId: makeId('sli'),
          saleId: offlineSaleId,
          organizationId: organization.organizationId,
          branchId: activeBranchId,
          locationId: c.locationId,
          productId: c.product.productId,
          productName: c.product.name,
          sku: c.product.sku,
          unitCode: c.unitCode,
          unitName: c.unitName,
          conversionFactor: c.conversionFactor,
          baseQuantity: roundStockQty(c.quantity * c.conversionFactor, 4),
          quantity: c.quantity,
          returnedQuantity: 0,
          unitPriceMinor: c.unitPriceMinor,
          costPriceMinor: c.costPriceMinor,
          discountMinor: c.discountMinor,
          taxMinor: lineCalc.taxMinor,
          lineTotalMinor: lineCalc.lineTotalMinor,
        };
      });

      const provisionalSale: Sale = {
        saleId: offlineSaleId,
        transactionNumber: provisionalNumber,
        idempotencyKey,
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        locationId: saleHeaderLocationId,
        locationName: saleHeaderLocationName,
        terminalId: selectedTerminal?.terminalId,
        cashierId: userProfile.uid,
        cashierName: userProfile.fullName,
        customerId: custId,
        customerName: custName,
        itemCount: cart.reduce((s, c) => s + c.quantity, 0),
        subtotalMinor: totals.subtotalMinor,
        discountMinor: totals.discountMinor,
        taxMinor: totals.taxMinor,
        totalMinor: totals.totalMinor,
        cogsMinor: totals.cogsMinor,
        amountTenderedMinor: totalTenderedMinor,
        changeMinor: Math.max(0, totalTenderedMinor - totals.totalMinor),
        paymentMethod: payments.length > 1 ? 'split' : (payments[0]?.method || 'cash'),
        paymentStatus: 'paid',
        saleStatus: 'completed',
        createdAt: new Date(),
      };

      setReceiptSale(provisionalSale);
      setReceiptItems(provisionalItems);
      setCart([]);
      setOrderDiscountInput('0');
      setOrderNote('');
      setSelectedCustomerId('');
      setLoyaltyPointsInput('0');
      setStoreCreditInput('0');
      setAllowCreditSale(false);
      setDiscountOverrideGranted(false);
      setWholesaleOverrideGranted(false);
      setCreditOverrideGranted(false);
      setOverrideApprovedBy('');
      setShowPayment(false);
      setIdempotencyKey(makeId('idem'));
      notify(
        'info',
        'Saved to Offline Sync Queue',
        `Receipt ${provisionalNumber} queued locally and will auto-sync on reconnect.`
      );
    };

    setProcessingSale(true);
    let timeoutId: number | undefined;
    try {
      if (!isOnline) {
        if (usesOnlineOnlyFeatures) {
          notify(
            'error',
            'Internet Required',
            'Wholesale tier, loyalty redemptions, store credit, and credit sales require an active connection.'
          );
          return;
        }
        queueSaleLocallyAndPrint(cust?.fullName, cust?.customerId);
        return;
      }

      const salePromise = processPosSale({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        locationId: saleHeaderLocationId,
        locationName: saleHeaderLocationName,
        terminalId: selectedTerminal?.terminalId,
        settingId: systemSettings?.settingId,
        cashierName: userProfile.fullName,
        cashSessionId: activeCashSession?.sessionId,
        customerId: cust?.customerId,
        customerName: cust?.fullName,
        priceTier,
        loyaltyPointsUsed: reqLoyaltyPoints > 0 ? reqLoyaltyPoints : undefined,
        storeCreditUsedMinor: appliedStoreCreditMinor > 0 ? appliedStoreCreditMinor : undefined,
        promoCode: appliedPromo && appliedPromoDiscountMinor > 0 ? appliedPromo.code : undefined,
        giftCardCode: appliedGiftCard && appliedGiftCardMinor > 0 ? appliedGiftCard.code : undefined,
        quotationId: activeQuotationId || undefined,
        allowCreditSale: allowCreditSale && Boolean(cust),
        overrideApprovedBy: resolvedOverrideApprovedBy || undefined,
        orderDiscountMinor,
        saleBoms: manufacturingBoms,
        ...(restaurantOrderDetailsActive
          ? { orderType, tableNumber: tableNumber.trim() || undefined }
          : {}),
        ...(orderNote.trim() ? { orderNote: orderNote.trim() } : {}),
        items: cart.map((c) => ({
          productId: c.product.productId,
          productName: c.product.name,
          sku: c.product.sku,
          locationId: c.locationId,
          locationName: c.locationName,
          unitCode: c.unitCode,
          unitName: c.unitName,
          conversionFactor: c.conversionFactor,
          quantity: c.quantity,
          discountMinor: c.discountMinor,
          taxCategory: resolveProductTaxCategory(c.product, defaultTaxCategory),
          ...(c.itemNote?.trim() ? { itemNote: c.itemNote.trim().slice(0, 240) } : {}),
          ...(c.product.prepLocationId ? { prepLocationId: c.product.prepLocationId } : {}),
        })),
        payments,
        idempotencyKey,
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(() => {
          reject(new Error('Connection timed out while reaching server.'));
        }, 15000);
      });

      const res = await Promise.race([salePromise, timeoutPromise]);

      const tenderCount =
        payments.length +
        (appliedStoreCreditMinor > 0 ? 1 : 0) +
        ((res.giftCardUsedMinor || 0) > 0 ? 1 : 0);
      const hasCredit = (res.creditBalanceMinor || 0) > 0;
      const resolvedMethod: Sale['paymentMethod'] =
        hasCredit && tenderCount === 0
          ? 'credit'
          : tenderCount > 1 || (hasCredit && tenderCount > 0)
            ? 'split'
            : payments[0]?.method || (appliedStoreCreditMinor > 0 ? 'store_credit' : 'cash');

      const syntheticSale: Sale = {
        saleId: res.saleId,
        transactionNumber: res.transactionNumber,
        idempotencyKey,
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        locationId: activeSellingLocation?.locationId,
        locationName: activeSellingLocation?.name,
        terminalId: selectedTerminal?.terminalId,
        cashierId: userProfile.uid,
        cashierName: userProfile.fullName,
        customerId: cust?.customerId,
        customerName: cust?.fullName,
        itemCount: cart.reduce((s, c) => s + c.quantity, 0),
        subtotalMinor: res.subtotalMinor,
        discountMinor: res.discountMinor,
        promoCode: res.promoCode,
        promoDiscountMinor: res.promoDiscountMinor,
        giftCardCode: res.giftCardCode,
        giftCardUsedMinor: res.giftCardUsedMinor,
        quotationId: res.quotationId,
        taxMinor: res.taxMinor,
        totalMinor: res.totalMinor,
        cogsMinor: totals.cogsMinor,
        amountTenderedMinor: res.amountTenderedMinor,
        changeMinor: res.changeMinor,
        priceTier: res.priceTier,
        loyaltyPointsEarned: res.loyaltyPointsEarned,
        loyaltyPointsUsed: res.loyaltyPointsUsed,
        loyaltyDiscountMinor: res.loyaltyDiscountMinor,
        storeCreditUsedMinor: res.storeCreditUsedMinor,
        creditBalanceMinor: res.creditBalanceMinor,
        overrideApprovedBy: res.overrideApprovedBy,
        paymentMethod: resolvedMethod,
        paymentStatus: hasCredit ? (tenderCount > 0 ? 'partial' : 'credit') : 'paid',
        saleStatus: 'completed',
        ...(restaurantOrderDetailsActive
          ? { orderType, tableNumber: tableNumber.trim() || undefined }
          : {}),
        ...(orderNote.trim() ? { orderNote: orderNote.trim() } : {}),
        createdAt: new Date(),
      };

      if (restaurantDispatchActive) {
        void dispatchStationTicketsAfterSale({
          organizationId: organization.organizationId,
          businessName: organization.businessName,
          branchId: activeBranchId,
          branchName: activeBranch?.branchName,
          currencySymbol: sym,
          settings: systemSettings,
          sale: syntheticSale,
          items: res.items,
          products,
          locations: inventoryLocations,
          printers,
        }).then((dispatched) => {
          if (dispatched.ticketsCreated > 0 || dispatched.printJobsCreated > 0) {
            const stations = Array.from(new Set(dispatched.stationNames)).join(', ');
            notify(
              'info',
              'Station Tickets Sent',
              `Dispatched to ${stations || 'station printer(s)'}.`
            );
          }
        });
      }

      if (restaurantOrderDetailsActive && orderType === 'dine_in' && tableNumber.trim()) {
        const cleanedTable = tableNumber.trim().toUpperCase();
        const targetBranch = activeBranchId || 'main';
        const allOrgTables = loadDiningTables(organization.organizationId);
        let changed = false;
        const nextOrgTables = allOrgTables.map((t) => {
          if (
            t.branchId === targetBranch &&
            t.tableNumber.toUpperCase() === cleanedTable &&
            t.status === 'available'
          ) {
            changed = true;
            return { ...t, status: 'occupied' as const, openedAtIso: new Date().toISOString() };
          }
          return t;
        });
        if (changed) {
          saveDiningTables(organization.organizationId, nextOrgTables);
          setBranchDiningTables(nextOrgTables.filter((t) => t.branchId === targetBranch));
        }
      }

      setReceiptSale(syntheticSale);
      setReceiptItems(res.items);
      setCart([]);
      setOrderDiscountInput('0');
      setOrderNote('');
      setTableNumber('');
      setOrderType('dine_in');
      setSelectedCustomerId('');
      setLoyaltyPointsInput('0');
      setStoreCreditInput('0');
      setActiveQuotationId(null);
      setActiveQuotationNumber(null);
      setAppliedPromo(null);
      setPromoCodeInput('');
      setAppliedGiftCard(null);
      setGiftCardInput('');
      setAllowCreditSale(false);
      setDiscountOverrideGranted(false);
      setWholesaleOverrideGranted(false);
      setCreditOverrideGranted(false);
      setOverrideApprovedBy('');
      setShowPayment(false);
      setIdempotencyKey(makeId('idem'));
      notify('success', 'Sale Completed', `Receipt ${res.transactionNumber} recorded.`);
    } catch (err) {
      if (shouldQueueOfflineError(err) && !usesOnlineOnlyFeatures) {
        queueSaleLocallyAndPrint(cust?.fullName, cust?.customerId);
      } else {
        let errorMessage = err instanceof Error ? err.message : 'Unable to complete transaction.';
        if (errorMessage.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(errorMessage) as { error?: string };
            if (parsed.error) errorMessage = parsed.error;
          } catch {
            // Keep original message
          }
        }
        notify('error', 'Checkout Failed', errorMessage);
      }
    } finally {
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
      setProcessingSale(false);
    }
  };

  confirmPaymentFromShortcutRef.current = () => {
    if (
      processingSale ||
      (!allowCreditSale && totalTenderedMinor < netPayableDueMinor) ||
      (needsCreditOverride && !canBypassLimitsDirectly)
    ) {
      return;
    }
    void handleCompleteSale();
  };

  const handleQuickCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId || !newCustName.trim()) return;
    try {
      const id = await createCustomer(organization.organizationId, activeBranchId, {
        fullName: newCustName,
        phone: newCustPhone,
      });
      setSelectedCustomerId(id);
      setNewCustName('');
      setNewCustPhone('');
      setShowNewCustomer(false);
      notify('success', 'Customer Registered', 'Customer attached to current sale.');
    } catch (err) {
      notify('error', 'Failed', err instanceof Error ? err.message : 'Error creating customer');
    }
  };

  const totalCartItems = roundStockQty(
    cart.reduce((s, c) => s + c.quantity, 0),
    4
  );

  return (
    <div className="space-y-4 lg:space-y-0 lg:grid lg:grid-cols-12 gap-4 items-start">
      {/* Mobile / Portrait-Tablet Segmented Switcher (< lg) */}
      <div className="lg:hidden api-glass-card p-1.5 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => setMobileTab('catalog')}
          className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            mobileTab === 'catalog'
              ? 'bg-[#2563EB] text-white'
              : 'text-[#64748B] dark:text-slate-300 hover:bg-[#F5F7FB] dark:hover:bg-slate-800'
          }`}
        >
          Catalog ({branchProducts.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('cart')}
          className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap font-mono tabular-nums ${
            mobileTab === 'cart'
              ? 'bg-[#2563EB] text-white'
              : 'text-[#172033] dark:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800'
          }`}
        >
          Cart ({totalCartItems}) · {formatMoney(totals.totalMinor, sym)}
        </button>
      </div>

      {/* Left: Catalog & Barcode Scanner */}
      <div
        className={`lg:col-span-7 xl:col-span-8 space-y-4 ${
          mobileTab === 'cart' ? 'hidden lg:block' : 'block'
        }`}
      >
        {!activeCashSession && (
          <div className="api-glass-card !border-amber-200 dark:!border-amber-700/70 !bg-amber-50/70 dark:!bg-amber-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-amber-900 dark:text-amber-100">
              No active cash register shift is open at{' '}
              <strong>{activeBranch?.branchName}</strong>. Cash payments require an open shift.
            </p>
            <Link
              to="/cash-register"
              className="px-3.5 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-amber-600 text-white text-xs font-semibold whitespace-nowrap transition-colors"
            >
              Open Shift
            </Link>
          </div>
        )}

        <div className="api-glass-card p-4 space-y-3.5">
          {/* Scanner & Terminal Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E2E8F0] dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#172033] dark:text-white">
                <span className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-400 flex items-center justify-center">
                  <Barcode className="w-4 h-4" />
                </span>
                POS Terminal
              </span>
              {branchTerminals.length > 0 && (
                <div className="inline-flex items-center gap-1.5 ml-1">
                  <Monitor className="w-3.5 h-3.5 text-[#64748B]" />
                  <select
                    aria-label="Active POS Terminal"
                    value={selectedTerminalId}
                    onChange={(e) => setSelectedTerminalId(e.target.value)}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-white"
                  >
                    {branchTerminals.map((t) => (
                      <option key={t.terminalId} value={t.terminalId}>
                        {t.terminalCode} · {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {branchLocations.length > 0 && (
                <div className="inline-flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#0D9488]" />
                  {canOverrideLocation && branchLocations.length > 1 ? (
                    <select
                      aria-label="Active Selling Location"
                      value={
                        isAllLocationsMode
                          ? ALL_SELLABLE_LOCATIONS_VALUE
                          : activeSellingLocation?.locationId || ''
                      }
                      onChange={(e) => setSelectedLocationOverride(e.target.value)}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-white"
                    >
                      <option value={ALL_SELLABLE_LOCATIONS_VALUE}>
                        All Sellable Locations ({branchLocations.length})
                      </option>
                      {branchLocations.map((loc) => (
                        <option key={loc.locationId} value={loc.locationId}>
                          {loc.name} ({getLocationTypeLabel(loc.locationType, loc.customTypeName)})
                        </option>
                      ))}
                    </select>
                  ) : activeSellingLocation ? (
                    <span
                      title="Assigned terminal selling location"
                      className="px-2.5 py-1 text-[11px] font-semibold bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-white"
                    >
                      {activeSellingLocation.name}
                    </span>
                  ) : null}
                </div>
              )}
              <span className="text-[11px] text-[#64748B] dark:text-slate-400 hidden xl:inline">
                <kbd className="px-1.5 py-0.5 bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded text-[10px] font-mono font-semibold text-[#172033] dark:text-slate-200">F2</kbd> scan ·{' '}
                <kbd className="px-1.5 py-0.5 bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded text-[10px] font-mono font-semibold text-[#172033] dark:text-slate-200">F4</kbd> search ·{' '}
                <kbd className="px-1.5 py-0.5 bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded text-[10px] font-mono font-semibold text-[#172033] dark:text-slate-200">F8</kbd> hold ·{' '}
                <kbd className="px-1.5 py-0.5 bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded text-[10px] font-mono font-semibold text-[#172033] dark:text-slate-200">F9</kbd> pay
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <OfflineConnectivityBadge
                isOnline={isOnline}
                queuedCount={queuedOfflineCount}
                failedCount={failedOfflineCount}
                offlineTerminalCount={offlineTerminalCount}
                syncing={syncingOfflineQueue}
                onSyncNow={() => void handleManualSyncQueue()}
                compact
                showWhenOnline
              />
              <button
                type="button"
                onClick={() => setShowHeldOrders(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                  heldOrders.length > 0
                    ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-700 text-amber-800 dark:text-amber-200 hover:bg-amber-100'
                    : 'api-pill-btn'
                }`}
              >
                <PauseCircle className="w-3.5 h-3.5 text-amber-500 enterprise-swing" />
                Held ({heldOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setShowRecentReceipts(true)}
                className="api-pill-btn px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap"
              >
                <Receipt className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 enterprise-swing" />
                Receipts
              </button>
              <button
                type="button"
                onClick={() => setShowShiftDrawer(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                  activeCashSession
                    ? 'bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800 text-[#0D9488] dark:text-teal-300'
                    : 'api-pill-btn text-[#64748B]'
                }`}
                title={
                  systemSettings?.blindCloseEnabled
                    ? 'Blind Close Mode active — expected balance hidden'
                    : 'View active cash shift drawer balance'
                }
              >
                <Wallet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 enterprise-swing" />
                <span className="font-mono tabular-nums">
                  {activeCashSession
                    ? systemSettings?.blindCloseEnabled
                      ? 'Shift Open (Blind)'
                      : formatMoney(activeCashSession.expectedClosingBalanceMinor, sym)
                    : 'No Shift'}
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updateScannerConfig((prev) => ({ ...prev, wedgeEnabled: !prev.wedgeEnabled }))
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                  wedgeEnabled
                    ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-300'
                    : 'api-pill-btn text-[#64748B]'
                }`}
                title="Capture rapid input bursts from USB/Bluetooth hardware barcode scanners anywhere on this page"
              >
                <Zap className={`w-3 h-3 enterprise-swing ${wedgeEnabled ? 'text-cyan-500 dark:text-cyan-400' : 'text-[#64748B]'}`} />
                Auto-Scan {wedgeEnabled ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => setShowScannerConfig(true)}
                className="api-pill-btn px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap"
                title="Configure scanner prefix/suffix stripping, inter-key delay, and auto-flush speed"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 enterprise-swing" />
                <span>Scanner</span>
                <span className="font-mono tabular-nums text-[10px] text-[#64748B]">
                  {scannerConfig.interKeyDelayMs}ms
                </span>
              </button>
              <a
                href={
                  organization?.organizationId && activeBranchId
                    ? `/customer-display?org=${encodeURIComponent(organization.organizationId)}&branch=${encodeURIComponent(activeBranchId)}`
                    : '/customer-display'
                }
                target="_blank"
                rel="noopener"
                onClick={() => {
                  const current = latestCustomerDisplayPayloadRef.current;
                  if (current) {
                    publishCustomerDisplayState(
                      { ...current, updatedAt: Date.now() },
                      { immediateServerSync: true }
                    );
                  }
                }}
                className="api-pill-btn px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap"
                title="Open dual-screen customer display window locked to this branch"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#0D9488]" />
                Customer Screen
              </a>
              <button
                type="button"
                onClick={() =>
                  updateScannerConfig((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }))
                }
                className={`p-1.5 rounded-lg border transition-colors ${
                  soundEnabled
                    ? 'api-pill-btn text-[#2563EB] dark:text-blue-400'
                    : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-[#DC2626] dark:text-red-400'
                }`}
                title={soundEnabled ? 'Mute scanner beep' : 'Enable scanner beep'}
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Barcode + Search Inputs */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
            <form onSubmit={handleBarcodeSubmit} className="lg:col-span-7 flex items-center gap-2">
              <div className="relative flex-1">
                <Barcode className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={barcodeInputRef}
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  placeholder="Scan barcode, SKU, or 3*barcode..."
                  autoComplete="off"
                  className="w-full h-9 pl-9 pr-3 text-xs font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setShowCameraScanner(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold whitespace-nowrap shrink-0 shadow-xs transition-colors"
                title="Scan EAN, UPC, or SKU barcodes with device camera"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Camera</span>
              </button>
            </form>
            <div className="lg:col-span-5 relative">
              <Search className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products by name, SKU, barcode (F4)..."
                className="w-full h-9 pl-9 pr-8 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear product search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {lastScan && (
            <div
              className={`px-3.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                lastScan.status === 'success'
                  ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-[#172033] dark:text-blue-200'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-[#DC2626] dark:text-red-200'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {lastScan.status === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-[#DC2626] dark:text-red-400 shrink-0" />
                )}
                <span className="font-mono font-semibold shrink-0">[{lastScan.code}]</span>
                <span className="truncate font-medium">{lastScan.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setLastScan(null)}
                className="text-[#64748B] hover:text-[#172033] dark:hover:text-white shrink-0"
                aria-label="Dismiss scan message"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Category Filters & View Switcher */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  selectedCategory === 'all'
                    ? 'bg-[#2563EB] text-white shadow-xs'
                    : 'bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                }`}
              >
                All ({branchProducts.length})
              </button>
              {effectiveCategories
                .filter((c) => c.status === 'active')
                .map((c) => (
                  <button
                    key={c.categoryId}
                    type="button"
                    onClick={() => setSelectedCategory(c.categoryId)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      selectedCategory === c.categoryId
                        ? 'bg-[#2563EB] text-white shadow-xs'
                        : 'bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {(activeSellingLocation || isAllLocationsMode) && (
                <button
                  type="button"
                  onClick={toggleOnlyStockedAtLocation}
                  aria-pressed={onlyStockedAtLocation}
                  title={
                    isAllLocationsMode
                      ? onlyStockedAtLocation
                        ? 'Showing items in stock across your allowed sellable locations. Click to show all branch items.'
                        : 'Showing all sellable branch items. Click to show only items in stock across your allowed sellable locations.'
                      : onlyStockedAtLocation
                        ? `Showing only items stocked at ${activeSellingLocation?.name}. Click to show all branch items.`
                        : `Showing all sellable branch items. Click to show only items stocked at ${activeSellingLocation?.name}.`
                  }
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
                    onlyStockedAtLocation
                      ? 'bg-teal-50 dark:bg-teal-950/60 border-teal-300 dark:border-teal-700 text-teal-700 dark:text-teal-300'
                      : 'bg-[#F5F7FB] dark:bg-[#0B1320] border-[#E2E8F0] dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                  }`}
                >
                  {isAllLocationsMode ? 'In stock' : 'In stock here'}
                </button>
              )}
              <div className="flex items-center bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700/80 p-0.5 rounded-lg shrink-0">
                <button
                  type="button"
                  onClick={() => setMenuView('compact')}
                  title="Compact grid view"
                  aria-label="Compact product grid"
                  className={`p-1.5 rounded-md transition-colors ${
                    menuView === 'compact'
                      ? 'bg-white dark:bg-[#1E3352] text-[#2563EB] dark:text-blue-400 shadow-xs'
                      : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setMenuView('list')}
                  title="Dense list view"
                  aria-label="Dense product list"
                  className={`p-1.5 rounded-md transition-colors ${
                    menuView === 'list'
                      ? 'bg-white dark:bg-[#1E3352] text-[#2563EB] dark:text-blue-400 shadow-xs'
                      : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Product Grid / List */}
        {menuView === 'compact' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
            {branchProducts.map((p) => {
              const inv = inventoryByProduct.get(p.productId);
              const norm = normalizeProduct(p);
              const avail = getProductAvailability(p);
              const defaultUnit = resolveUnitConfigForProduct(p, undefined, activeBranchId, inv || null);
              const price = getUnitPriceForTier(p, inv, priceTier, defaultUnit);
              const isWholesale =
                priceTier === 'wholesale' &&
                Boolean(
                  (defaultUnit.wholesalePriceMinor && defaultUnit.wholesalePriceMinor > 0) ||
                    (defaultUnit.conversionFactor === 1 && p.wholesalePriceMinor && p.wholesalePriceMinor > 0)
                );
              const outOfStock =
                avail.trackStock && (!avail.hasRecord || (!allowNegative && avail.availableBaseQty <= 0));
              const isLow =
                avail.trackStock && avail.hasRecord && avail.availableBaseQty <= avail.reorderLevel;
              const safeImg = sanitizeImageSrc(p.imageUrl);
              const sellableUnitsCount = getSellableUnitsForProduct(p, activeBranchId, inv || null).length;
              const fefoHint = p.trackExpiryBatch
                ? getEarliestBatchHint(stockBatches, activeBranchId, p.productId)
                : null;
              return (
                <button
                  key={p.productId}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProductToCart(p, 1, defaultUnit)}
                  className="group text-left api-glass-card corp-card-hover p-2.5 hover:!border-[#2563EB] dark:hover:!border-blue-400 flex flex-col justify-between gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="w-full h-22 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 overflow-hidden flex items-center justify-center shrink-0 relative">
                    {safeImg ? (
                      <img
                        src={safeImg}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                    ) : (
                      <Package className="w-6 h-6 text-[#64748B] dark:text-slate-500" />
                    )}
                    <span
                      className={`absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold border backdrop-blur-xs ${
                        !avail.trackStock
                          ? 'bg-indigo-50/95 text-indigo-700 border-indigo-200 dark:bg-indigo-950/90 dark:text-indigo-300 dark:border-indigo-800'
                          : outOfStock
                            ? 'bg-red-50/95 text-[#DC2626] border-red-200 dark:bg-red-950/90 dark:text-red-300 dark:border-red-800'
                            : isLow
                              ? 'bg-amber-50/95 text-amber-700 border-amber-200 dark:bg-amber-950/90 dark:text-amber-300 dark:border-amber-800'
                              : 'bg-white/95 text-[#16A34A] border-[#E2E8F0] dark:bg-slate-900/90 dark:text-emerald-400 dark:border-slate-700'
                      }`}
                    >
                      {!avail.trackStock
                        ? norm.itemType === 'service'
                          ? 'Service'
                          : 'Untracked'
                        : avail.hasRecord
                          ? `${avail.availableBaseQty} ${norm.baseUnit}`
                          : '0'}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-semibold text-[#172033] dark:text-white line-clamp-2 leading-snug">
                      {p.name}
                    </p>
                    <p className="text-[10.5px] font-mono text-[#64748B] dark:text-slate-400 mt-0.5 truncate">
                      {p.sku}
                      {sellableUnitsCount > 1 ? ` · ${sellableUnitsCount}u` : ''}
                      {p.isBundle ? ' · Kit' : avail.sourceType === 'bom' ? ' · Recipe' : ''}
                    </p>
                    {isAllLocationsMode && avail.trackStock && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {getProductLocationOptions(p.productId).map((opt) => (
                          <span
                            key={opt.location.locationId}
                            className={`px-1 py-0.5 rounded text-[9.5px] font-medium leading-none border ${
                              opt.availQty > 0
                                ? 'bg-teal-50/80 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300'
                                : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500'
                            }`}
                          >
                            {opt.location.name}: {opt.availQty}
                          </span>
                        ))}
                      </div>
                    )}
                    {fefoHint && (
                      <p
                        className={`text-[10px] font-mono mt-0.5 truncate flex items-center gap-1 ${
                          fefoHint.isExpired
                            ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                            : fefoHint.daysToExpiry <= 30
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-[#0D9488] dark:text-teal-400'
                        }`}
                      >
                        <Clock className="w-2.5 h-2.5 shrink-0" />
                        FEFO {fefoHint.batchNumber} · {fefoHint.expiryDate}
                      </p>
                    )}
                  </div>
                  <div className="pt-1.5 border-t border-[#E2E8F0]/80 dark:border-slate-800 flex items-center justify-between gap-1">
                    <span className="text-[13px] font-bold font-mono tabular-nums text-[#2563EB] dark:text-blue-400 truncate">
                      {formatMoney(price, sym)}
                      <span className="ml-0.5 text-[10px] font-sans text-[#64748B] dark:text-slate-400 font-normal">
                        /{defaultUnit.unitCode}
                      </span>
                      {isWholesale && (
                        <span className="ml-1 text-[10px] text-[#0D9488] dark:text-teal-400 font-sans font-bold">
                          W
                        </span>
                      )}
                    </span>
                    <span className="text-[10.5px] font-semibold text-[#64748B] group-hover:text-[#2563EB] transition-colors shrink-0">
                      + Add
                    </span>
                  </div>
                </button>
              );
            })}
            {branchProducts.length === 0 && (
              <div className="col-span-full api-glass-card p-10 text-center space-y-2 text-xs font-medium text-[#64748B] dark:text-slate-400">
                <p>
                  {onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode)
                    ? isAllLocationsMode
                      ? 'No active sellable products are currently in stock across your allowed locations.'
                      : `No active sellable products are currently in stock at ${activeSellingLocation?.name}.`
                    : 'No active sellable products match your search or branch availability.'}
                </p>
                {onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode) && (
                  <button
                    type="button"
                    onClick={toggleOnlyStockedAtLocation}
                    className="api-pill-btn px-3 py-1 text-[11px] font-semibold text-[#172033] dark:text-slate-200 cursor-pointer"
                  >
                    Show all branch items
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="api-glass-card overflow-hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {branchProducts.map((p) => {
              const inv = inventoryByProduct.get(p.productId);
              const norm = normalizeProduct(p);
              const avail = getProductAvailability(p);
              const defaultUnit = resolveUnitConfigForProduct(p, undefined, activeBranchId, inv || null);
              const price = getUnitPriceForTier(p, inv, priceTier, defaultUnit);
              const isWholesale =
                priceTier === 'wholesale' &&
                Boolean(
                  (defaultUnit.wholesalePriceMinor && defaultUnit.wholesalePriceMinor > 0) ||
                    (defaultUnit.conversionFactor === 1 && p.wholesalePriceMinor && p.wholesalePriceMinor > 0)
                );
              const outOfStock =
                avail.trackStock && (!avail.hasRecord || (!allowNegative && avail.availableBaseQty <= 0));
              const isLow =
                avail.trackStock && avail.hasRecord && avail.availableBaseQty <= avail.reorderLevel;
              const fefoHint = p.trackExpiryBatch
                ? getEarliestBatchHint(stockBatches, activeBranchId, p.productId)
                : null;
              return (
                <button
                  key={p.productId}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProductToCart(p, 1, defaultUnit)}
                  className="w-full px-4 py-2.5 text-left hover:bg-[#F5F7FB] dark:hover:bg-slate-800/50 transition-colors flex items-center justify-between gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="min-w-0 flex-1 flex items-center gap-2.5">
                    <span className="text-[13px] font-semibold text-[#172033] dark:text-white truncate">
                      {p.name}
                    </span>
                    <span className="text-[11px] font-mono text-[#64748B] dark:text-slate-400 shrink-0">
                      {p.sku} · {defaultUnit.unitCode}
                    </span>
                    {isAllLocationsMode && avail.trackStock && (
                      <span className="text-[10px] font-medium text-teal-700 dark:text-teal-300 truncate max-w-[220px]">
                        {getProductLocationOptions(p.productId)
                          .map((o) => `${o.location.name}: ${o.availQty}`)
                          .join(' · ')}
                      </span>
                    )}
                    {fefoHint && (
                      <span
                        className={`text-[10px] font-mono shrink-0 ${
                          fefoHint.isExpired
                            ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                            : 'text-[#0D9488] dark:text-teal-400'
                        }`}
                      >
                        FEFO {fefoHint.batchNumber} ({fefoHint.expiryDate})
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        !avail.trackStock
                          ? 'text-indigo-600 dark:text-indigo-400 font-semibold'
                          : isLow || outOfStock
                            ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                            : 'text-[#16A34A] dark:text-emerald-400 font-medium'
                      }`}
                    >
                      {!avail.trackStock
                        ? norm.itemType === 'service'
                          ? 'Service'
                          : 'Untracked'
                        : avail.hasRecord
                          ? `${avail.availableBaseQty} ${norm.baseUnit}`
                          : 'Unstocked'}
                    </span>
                    <span className="text-[13px] font-bold font-mono tabular-nums text-[#2563EB] dark:text-blue-400 w-24 text-right">
                      {formatMoney(price, sym)}
                      {isWholesale && (
                        <span className="ml-1 text-[10px] text-[#0D9488] font-sans font-bold">W</span>
                      )}
                    </span>
                  </div>
                </button>
              );
            })}
            {branchProducts.length === 0 && (
              <div className="p-10 text-center space-y-2 text-xs font-medium text-[#64748B] dark:text-slate-400">
                <p>
                  {onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode)
                    ? isAllLocationsMode
                      ? 'No active sellable products are currently in stock across your allowed locations.'
                      : `No active sellable products are currently in stock at ${activeSellingLocation?.name}.`
                    : 'No active sellable products match your search or branch availability.'}
                </p>
                {onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode) && (
                  <button
                    type="button"
                    onClick={toggleOnlyStockedAtLocation}
                    className="api-pill-btn px-3 py-1 text-[11px] font-semibold text-[#172033] dark:text-slate-200 cursor-pointer"
                  >
                    Show all branch items
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right: Shopping Cart & Totals */}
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
                {activeBranch?.branchCode || 'POS'} · {priceTier === 'wholesale' ? 'Wholesale' : 'Retail'}
              </p>
            </div>
          </div>
          {cart.length > 0 && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowHoldModal(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap"
                title="Park this order to resume later (F8)"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                Hold
              </button>
              {confirmClearCart ? (
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClearCart(false);
                      setCart([]);
                      setOrderDiscountInput('0');
                      setOrderNote('');
                      setTableNumber('');
                      setOrderType('dine_in');
                      setLoyaltyPointsInput('0');
                      setStoreCreditInput('0');
                      setActiveQuotationId(null);
                      setActiveQuotationNumber(null);
                      setAppliedPromo(null);
                      setPromoCodeInput('');
                      setAppliedGiftCard(null);
                      setGiftCardInput('');
                      setAllowCreditSale(false);
                      setDiscountOverrideGranted(false);
                      setWholesaleOverrideGranted(false);
                      setCreditOverrideGranted(false);
                      setOverrideApprovedBy('');
                    }}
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
              onClick={() => {
                setActiveQuotationId(null);
                setActiveQuotationNumber(null);
              }}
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
              {!wholesalePlanEnabled && (
                <span className="ml-1 text-[10px]">(Business+)</span>
              )}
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
                        : tier === 'wholesale' && !canSwitchWholesale && selectedCustomer?.priceTier !== 'wholesale'
                          ? 'Requires Wholesale permission or Supervisor PIN'
                          : undefined
                    }
                    onClick={() => handleSelectPriceTier(tier)}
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
            {hasPermission('customers.create') && (
              <button
                type="button"
                onClick={() => setShowNewCustomer(true)}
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
                  <span className="font-mono tabular-nums">{selectedCustomer.transactionCount}</span> visits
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
                    Owing: {formatMoney(customerPrevCreditBalanceMinor, sym)} / {formatMoney(customerCreditLimitMinor, sym)}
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
            const sellableUnits = getSellableUnitsForProduct(line.product, activeBranchId, inv || null);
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
                        if (isAllLocationsMode || (activeSellingLocation && line.locationId !== activeSellingLocation.locationId)) {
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
                      <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">Disc:</span>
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
                {([
                  { value: 'dine_in', label: 'Dine-In' },
                  { value: 'takeaway', label: 'Takeaway' },
                  { value: 'delivery', label: 'Delivery' },
                ] as const).map((opt) => (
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

          {cart.length > 0 && (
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
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
            />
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
                        onClick={() => {
                          setDiscountOverrideGranted(true);
                          setOverrideApprovedBy(`Direct Override (${userProfile?.fullName || 'Supervisor'})`);
                          notify('success', 'Discount Cap Unlocked', 'You can apply up to 100% discount on this sale.');
                        }}
                        className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        Bypass Cap
                      </button>
                    )}
                    {!discountOverrideGranted && !canBypassLimitsDirectly && systemSettings?.supervisorOverridePinHash && (
                      <button
                        type="button"
                        onClick={() =>
                          setPinModalContext({
                            reason: 'discount',
                            title: 'Supervisor Discount Override',
                            subtitle: `Current cashier cap is ${configuredMaxDiscountPct}%. Enter Supervisor PIN to allow up to 100% discount on this sale.`,
                          })
                        }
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
              {loyaltyCreditPlanEnabled && availableLoyaltyPoints > 0 && loyaltyPointValueMinor > 0 && (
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
            <div className="space-y-1.5 pt-1.5 border-t border-[#E2E8F0] dark:border-slate-800">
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
                    onClick={() => {
                      setAppliedPromo(null);
                      setPromoCodeInput('');
                    }}
                    className="px-2 py-1 text-[11px] font-semibold rounded-md border border-rose-200 dark:border-rose-800 text-[#DC2626] dark:text-red-400"
                  >
                    Remove
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={promoValidating || !promoCodeInput.trim()}
                    onClick={() => void handleApplyPromoCode()}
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
                    onClick={() => {
                      setAppliedGiftCard(null);
                      setGiftCardInput('');
                    }}
                    className="px-2 py-1 text-[11px] font-semibold rounded-md border border-rose-200 dark:border-rose-800 text-[#DC2626] dark:text-red-400"
                  >
                    Remove
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={giftCardValidating || !giftCardInput.trim()}
                    onClick={() => void handleApplyGiftCard()}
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

          <div className="flex justify-between text-xs text-[#64748B] dark:text-slate-300 font-medium">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums text-[#172033] dark:text-white">{formatMoney(totals.subtotalMinor, sym)}</span>
          </div>
          <div className="flex justify-between text-xs text-[#64748B] dark:text-slate-300 font-medium">
            <span>Discounts</span>
            <span className="font-mono tabular-nums">-{formatMoney(Math.max(0, totals.discountMinor - appliedPromoDiscountMinor), sym)}</span>
          </div>
          {appliedPromoDiscountMinor > 0 && (
            <div className="flex justify-between text-xs text-[#0D9488] dark:text-teal-400 font-medium">
              <span>Promo ({appliedPromo?.code})</span>
              <span className="font-mono tabular-nums">-{formatMoney(appliedPromoDiscountMinor, sym)}</span>
            </div>
          )}
          {loyaltyDiscountMinor > 0 && (
            <div className="flex justify-between text-xs text-amber-700 dark:text-amber-300 font-medium">
              <span>Loyalty Discount ({reqLoyaltyPoints} pts)</span>
              <span className="font-mono tabular-nums">-{formatMoney(loyaltyDiscountMinor, sym)}</span>
            </div>
          )}
          {appliedStoreCreditMinor > 0 && (
            <div className="flex justify-between text-xs text-[#2563EB] dark:text-blue-300 font-medium">
              <span>Store Credit Applied</span>
              <span className="font-mono tabular-nums">-{formatMoney(appliedStoreCreditMinor, sym)}</span>
            </div>
          )}
          {appliedGiftCardMinor > 0 && (
            <div className="flex justify-between text-xs text-violet-700 dark:text-violet-300 font-medium">
              <span>Gift Card ({appliedGiftCard?.code})</span>
              <span className="font-mono tabular-nums">-{formatMoney(appliedGiftCardMinor, sym)}</span>
            </div>
          )}
          <div className="flex justify-between text-xs text-[#64748B] dark:text-slate-300 font-medium">
            <span>
              Tax ({organization?.taxLabel || 'VAT'}
              {taxIncludedInPrice ? ' · Incl. in price' : ''})
            </span>
            <span className="font-mono tabular-nums text-[#172033] dark:text-white">
              {formatTaxDisplayValue({
                taxMinor: totals.taxMinor,
                currencySymbol: sym,
                defaultTaxRateBps,
                taxDisplayMode: systemSettings?.taxDisplayMode,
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
              Est. Loyalty Earned: +{Math.floor((netPayableDueMinor * loyaltyEarnRateBps) / (10000 * loyaltyPointValueMinor))} pts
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
                  disabled={!entitlementsLoading && entitlements ? !entitlements.isOperational : false}
                  onClick={() => openPaymentWithCash(amtMinor)}
                  className="px-2.5 py-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-[#2563EB] text-[11px] font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-200 whitespace-nowrap disabled:opacity-50"
                >
                  {idx === 0 ? 'Exact' : formatMoney(amtMinor, sym)}
                </button>
              ))}
            </div>
          )}

          {!entitlementsLoading && entitlements && !entitlements.isOperational && (
            <p className="text-xs text-[#DC2626] dark:text-red-200 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg p-2.5">
              {entitlements.blockingReason || 'Subscription is inactive. Renew in Plan & Billing to process sales.'}
            </p>
          )}

          <div className="flex items-center gap-2 pt-1">
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHoldModal(true)}
                className="api-pill-btn py-2.5 px-3.5 text-amber-800 dark:text-amber-300 text-xs font-semibold whitespace-nowrap"
                title="Park current order (F8)"
              >
                <PauseCircle className="w-4 h-4 text-[#F59E0B]" />
                Hold
              </button>
            )}
            <button
              type="button"
              disabled={cart.length === 0 || (!entitlementsLoading && entitlements ? !entitlements.isOperational : false)}
              onClick={openPaymentModal}
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-xs transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <CreditCard className="w-4 h-4" />
              Complete Sale
            </button>
          </div>
        </div>
      </div>

      {/* Payment Modal */}
      {showPayment && (
        <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#0B1320]/70 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-xl max-w-lg w-full p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-[#172033] dark:text-white">
                Payment Confirmation
              </h3>
              <button
                type="button"
                onClick={() => setShowPayment(false)}
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#64748B] dark:text-slate-300">
                  Payable Amount Due
                </span>
                <span className="text-xl font-bold font-mono tabular-nums text-[#172033] dark:text-white">
                  {formatMoney(netPayableDueMinor, sym)}
                </span>
              </div>
              {(loyaltyDiscountMinor > 0 || appliedStoreCreditMinor > 0) && (
                <p className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-slate-400">
                  Order Total {formatMoney(totals.totalMinor, sym)}
                  {loyaltyDiscountMinor > 0 ? ` · Loyalty -${formatMoney(loyaltyDiscountMinor, sym)}` : ''}
                  {appliedStoreCreditMinor > 0 ? ` · Store Credit -${formatMoney(appliedStoreCreditMinor, sym)}` : ''}
                </p>
              )}
            </div>

            {quickCashSuggestionsMinor.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                  Quick Cash Tender (fills active payment row)
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {quickCashSuggestionsMinor.map((amtMinor, idx) => (
                    <button
                      key={amtMinor}
                      type="button"
                      onClick={() => applyQuickTenderAmount(amtMinor)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100 whitespace-nowrap transition-colors"
                    >
                      {idx === 0 ? `Exact (${formatMoney(amtMinor, sym)})` : formatMoney(amtMinor, sym)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSplitPayments((prev) => [
                      {
                        method: supportedMethods.find((m) => m !== 'cash') || 'mobile_money',
                        amountStr:
                          remainingDueMinor > 0
                            ? fromMinorUnits(remainingDueMinor).toFixed(2)
                            : '0',
                        reference: '',
                      },
                      ...prev,
                    ]);
                    setActiveSplitIdx(0);
                  }}
                  className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                >
                  + Add Split Payment Method
                </button>
                {remainingDueMinor > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const currentRowMinor = Math.max(
                        0,
                        toMinorUnits(splitPayments[activeSplitIdx]?.amountStr || '0')
                      );
                      applyQuickTenderAmount(currentRowMinor + remainingDueMinor);
                    }}
                    className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                  >
                    Fill remaining ({formatMoney(remainingDueMinor, sym)})
                  </button>
                )}
              </div>

              {splitPayments.map((sp, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2 sm:p-0 rounded-lg bg-[#F8FAFC] sm:bg-transparent dark:bg-slate-900/50 sm:dark:bg-transparent border border-[#E2E8F0] sm:border-0 dark:border-slate-800">
                  <select
                    value={sp.method}
                    onChange={(e) => {
                      const val = e.target.value as SinglePaymentMethod;
                      setActiveSplitIdx(idx);
                      setSplitPayments((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, method: val } : row))
                      );
                    }}
                    className="sm:col-span-4 w-full px-2.5 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {supportedMethods.map((m) => (
                      <option key={m} value={m}>
                        {m.replace('_', ' ').toUpperCase()}
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-12 sm:contents gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={sp.amountStr}
                      onFocus={() => setActiveSplitIdx(idx)}
                      onChange={(e) =>
                        setSplitPayments((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, amountStr: e.target.value } : row
                          )
                        )
                      }
                      placeholder="Amount"
                      className="col-span-6 sm:col-span-4 px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    />
                    <input
                      type="text"
                      value={sp.reference}
                      onFocus={() => setActiveSplitIdx(idx)}
                      onChange={(e) =>
                        setSplitPayments((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, reference: e.target.value } : row
                          )
                        )
                      }
                      placeholder="Ref / Txn ID"
                      className={`${splitPayments.length > 1 ? 'col-span-5' : 'col-span-6'} sm:col-span-3 px-2.5 py-2 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB]`}
                    />
                    {splitPayments.length > 1 && (
                      <button
                        type="button"
                        aria-label="Remove payment split"
                        onClick={() => {
                          setSplitPayments((prev) => prev.filter((_, i) => i !== idx));
                          setActiveSplitIdx(0);
                        }}
                        className="col-span-1 text-[#64748B] hover:text-[#DC2626] flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {splitPayments.some((p) => p.method !== 'cash') && (
              <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-lg p-2.5">
                Notice: External Mobile Money / Card / Bank Transfer payment gateway APIs are not
                yet integrated. Confirm receipt manually on your terminal before completing.
              </p>
            )}

            {selectedCustomer && loyaltyCreditPlanEnabled && (
              <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] space-y-2">
                <label className="flex items-center justify-between gap-2 text-xs font-medium text-[#172033] dark:text-slate-200 cursor-pointer">
                  <span>
                    Allow Customer Credit / Pay Later for remaining balance
                    {!canCreditSaleRole && !creditOverrideGranted && (
                      <span className="ml-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                        (Requires Supervisor PIN)
                      </span>
                    )}
                  </span>
                  <input
                    type="checkbox"
                    checked={allowCreditSale}
                    onChange={(e) => setAllowCreditSale(e.target.checked)}
                    className="rounded border-[#E2E8F0] dark:border-slate-600 accent-[#2563EB]"
                  />
                </label>
                {allowCreditSale && (
                  <div className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      New Credit: <strong>{formatMoney(creditShortfallMinor, sym)}</strong>
                    </span>
                    <span>
                      Limit: {formatMoney(customerCreditLimitMinor, sym)} (Current Debt:{' '}
                      {formatMoney(customerPrevCreditBalanceMinor, sym)})
                    </span>
                  </div>
                )}
                {allowCreditSale && remainingDueMinor > 0 && !canCreditSaleRole && !creditOverrideGranted && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200">
                    <span>Credit sales require Customer Credit permission or Supervisor PIN.</span>
                    <button
                      type="button"
                      onClick={() =>
                        setPinModalContext({
                          reason: 'credit_sale',
                          title: 'Credit Sale Authorization',
                          subtitle: `Authorize selling ${formatMoney(remainingDueMinor, sym)} on credit to ${selectedCustomer.fullName}.`,
                        })
                      }
                      className="px-2.5 py-1 rounded bg-[#F59E0B] text-white font-semibold hover:bg-amber-600 whitespace-nowrap"
                    >
                      Enter PIN
                    </button>
                  </div>
                )}
                {needsCreditOverride && (canCreditSaleRole || creditOverrideGranted) && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200">
                    <span>
                      Credit limit exceeded. {canBypassLimitsDirectly ? 'Supervisor approval required.' : 'Supervisor PIN override required.'}
                    </span>
                    {canBypassLimitsDirectly ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCreditOverrideGranted(true);
                          setOverrideApprovedBy(`Direct Override (${userProfile?.fullName || 'Supervisor'})`);
                          notify('success', 'Credit Override Approved', 'Above-limit credit authorized for this order.');
                        }}
                        className="px-2.5 py-1 rounded bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] whitespace-nowrap"
                      >
                        Approve Above Limit
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setPinModalContext({
                            reason: 'credit',
                            title: 'Credit Limit Override',
                            subtitle: `Authorize ${formatMoney(creditShortfallMinor, sym)} credit above customer limit of ${formatMoney(customerCreditLimitMinor, sym)}.`,
                          })
                        }
                        className="px-2.5 py-1 rounded bg-[#F59E0B] text-white font-semibold hover:bg-amber-600 whitespace-nowrap"
                      >
                        Enter PIN
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5 text-xs pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
              {remainingDueMinor > 0 && (
                <div className="flex items-center justify-between text-[#DC2626] dark:text-red-400 font-medium">
                  <span>{allowCreditSale ? 'Credit Balance to Record:' : 'Remaining Balance Due:'}</span>
                  <span className="font-mono font-bold tabular-nums">
                    {formatMoney(remainingDueMinor, sym)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[#64748B] dark:text-slate-400">Change Due to Customer:</span>
                <span className="font-mono font-bold text-[#172033] dark:text-slate-100 tabular-nums">
                  {formatMoney(Math.max(0, totalTenderedMinor - netPayableDueMinor), sym)}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowPayment(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  processingSale ||
                  (!allowCreditSale && totalTenderedMinor < netPayableDueMinor) ||
                  (needsCreditOverride && !canBypassLimitsDirectly)
                }
                onClick={() => void handleCompleteSale()}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50 transition-colors shadow-xs"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{processingSale ? 'Completing Sale...' : 'Confirm & Print Receipt'}</span>
                {!processingSale && (
                  <kbd className="hidden sm:inline px-1.5 py-0.5 rounded bg-white/15 border border-white/25 text-[10px] font-mono leading-none">
                    Ctrl+↵
                  </kbd>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Customer Modal */}
      {showNewCustomer && (
        <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#0B1320]/70 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleQuickCreateCustomer(e)}
            className="api-glass-card rounded-xl max-w-sm w-full p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto my-auto"
          >
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Quick Register Customer
            </h3>
            <div>
              <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-white rounded-lg focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                Phone
              </label>
              <input
                type="text"
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-white rounded-lg focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewCustomer(false)}
                className="api-pill-btn px-4 py-1.5 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors"
              >
                Save Customer
              </button>
            </div>
          </form>
        </div>
      )}

      <HoldOrderModal
        open={showHoldModal}
        onClose={() => {
          setShowHoldModal(false);
          window.setTimeout(() => barcodeInputRef.current?.focus(), 50);
        }}
        onConfirm={handleParkOrder}
        itemCount={cart.reduce((s, c) => s + c.quantity, 0)}
        totalMinor={totals.totalMinor}
        currencySymbol={sym}
        defaultLabel={
          selectedCustomer
            ? selectedCustomer.fullName
            : `HOLD-${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
        }
        defaultNote={orderNote}
      />

      <HeldOrdersModal
        open={showHeldOrders}
        onClose={() => {
          setShowHeldOrders(false);
          window.setTimeout(() => barcodeInputRef.current?.focus(), 50);
        }}
        heldOrders={heldOrders}
        hasActiveCart={cart.length > 0}
        currencySymbol={sym}
        onResume={handleResumeHeldOrder}
        onDiscard={(holdId) => {
          persistHeldOrders(heldOrders.filter((h) => h.holdId !== holdId));
          notify('info', 'Held Order Discarded', 'Removed parked order from queue.');
        }}
        onClearAll={() => {
          persistHeldOrders([]);
          notify('info', 'Held Orders Cleared', 'All parked orders at this branch were removed.');
        }}
      />

      <RecentReceiptsModal
        open={showRecentReceipts}
        onClose={() => {
          setShowRecentReceipts(false);
          window.setTimeout(() => barcodeInputRef.current?.focus(), 50);
        }}
        sales={branchSales}
        currencySymbol={sym}
        loadingSaleId={loadingReprintId}
        onSelectSale={(sale) => void handleOpenRecentReceipt(sale)}
      />

      <ShiftDrawerModal
        open={showShiftDrawer}
        onClose={() => {
          setShowShiftDrawer(false);
          window.setTimeout(() => barcodeInputRef.current?.focus(), 50);
        }}
        session={activeCashSession}
        branchName={activeBranch?.branchName || 'Current Branch'}
        currencySymbol={sym}
        blindCloseEnabled={Boolean(systemSettings?.blindCloseEnabled)}
      />

      <BarcodeScannerModal
        open={showCameraScanner}
        onClose={() => {
          setShowCameraScanner(false);
          if (scannerConfig.autoFocusAfterScan) {
            window.setTimeout(() => barcodeInputRef.current?.focus(), 50);
          }
        }}
        onDetected={processScannedCode}
        soundEnabled={soundEnabled}
        onToggleSound={() =>
          updateScannerConfig((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }))
        }
        lastScan={lastScan}
        cartItemCount={cart.reduce((sum, line) => sum + line.quantity, 0)}
      />

      <ScannerConfigModal
        open={showScannerConfig}
        onClose={() => {
          setShowScannerConfig(false);
          if (scannerConfig.autoFocusAfterScan) {
            window.setTimeout(() => barcodeInputRef.current?.focus(), 50);
          }
        }}
        config={scannerConfig}
        onSave={(next) => {
          updateScannerConfig(next);
          notify(
            'success',
            'Scanner Settings Saved',
            `Delay ${next.interKeyDelayMs}ms · Terminator: ${next.terminatorKey.replace(/_/g, ' ')}`
          );
        }}
        products={products}
        activeBranchId={activeBranchId}
      />

      <ReceiptModal
        open={Boolean(receiptSale)}
        onClose={() => {
          setReceiptSale(null);
          if (scannerConfig.autoFocusAfterScan) {
            window.setTimeout(() => barcodeInputRef.current?.focus(), 50);
          }
        }}
        organization={organization}
        branch={activeBranch}
        settings={systemSettings}
        sale={receiptSale}
        items={receiptItems}
      />

      <SupervisorPinModal
        open={Boolean(pinModalContext)}
        onClose={() => setPinModalContext(null)}
        organizationId={organization?.organizationId || ''}
        pinHash={systemSettings?.supervisorOverridePinHash}
        title={pinModalContext?.title}
        subtitle={pinModalContext?.subtitle}
        onVerified={() => {
          const approverLabel = `Supervisor PIN (${userProfile?.fullName || 'Authorized'})`;
          setOverrideApprovedBy(approverLabel);
          if (pinModalContext?.reason === 'discount') {
            setDiscountOverrideGranted(true);
            notify('success', 'Discount Override Unlocked', 'Discount limit raised to 100% for this sale.');
          } else if (pinModalContext?.reason === 'wholesale') {
            setWholesaleOverrideGranted(true);
            applyPriceTierToCart('wholesale');
            notify('success', 'Wholesale Pricing Unlocked', 'Wholesale pricing enabled for this order.');
          } else if (pinModalContext?.reason === 'credit_sale' || pinModalContext?.reason === 'credit') {
            setCreditOverrideGranted(true);
            notify('success', 'Credit Override Unlocked', 'Customer credit sale approved for this order.');
          }
        }}
      />
    </div>
  );
}
