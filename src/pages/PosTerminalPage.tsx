import React, { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Barcode,
  Camera,
  CheckCircle2,
  ExternalLink,
  LayoutGrid,
  List,
  MapPin,
  Monitor,
  MoreHorizontal,
  PauseCircle,
  Receipt,
  Search,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type { ScanFeedbackState } from '../components/BarcodeScannerModal';
const BarcodeScannerModal = lazy(() =>
  import('../components/BarcodeScannerModal').then((m) => ({ default: m.BarcodeScannerModal }))
);
import {
  loadHeldOrders,
  saveHeldOrders,
  type HeldOrderRecord,
} from '../lib/heldOrders';
import { OfflineConnectivityBadge } from '../components/OfflineStatusIndicator';
import { PosCartPanel } from '../components/pos/PosCartPanel';
import { PosCatalogGrid } from '../components/pos/PosCatalogGrid';
import { PosPaymentModal } from '../components/pos/PosPaymentModal';
import { PosShortcutBar } from '../components/pos/PosShortcutBar';

const HoldOrderModal = lazy(() =>
  import('../components/PosTerminalModals').then((m) => ({ default: m.HoldOrderModal }))
);
const HeldOrdersModal = lazy(() =>
  import('../components/PosTerminalModals').then((m) => ({ default: m.HeldOrdersModal }))
);
const RecentReceiptsModal = lazy(() =>
  import('../components/PosTerminalModals').then((m) => ({ default: m.RecentReceiptsModal }))
);
const ShiftDrawerModal = lazy(() =>
  import('../components/PosTerminalModals').then((m) => ({ default: m.ShiftDrawerModal }))
);
const SupervisorPinModal = lazy(() =>
  import('../components/PosTerminalModals').then((m) => ({ default: m.SupervisorPinModal }))
);
const ReceiptModal = lazy(() =>
  import('../components/ReceiptModal').then((m) => ({ default: m.ReceiptModal }))
);
const ScannerConfigModal = lazy(() =>
  import('../components/ScannerConfigModal').then((m) => ({ default: m.ScannerConfigModal }))
);
const PosQuickCustomerModal = lazy(() =>
  import('../components/pos/PosQuickCustomerModal').then((m) => ({ default: m.PosQuickCustomerModal }))
);
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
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
import {
  buildCategoryMap,
  getEffectiveParentId,
  getSubcategories,
  getTopLevelCategories,
} from '../lib/categoryHierarchy';
import { buildNetPaymentBreakdown } from '../lib/paymentBreakdown';
import {
  type CustomerDisplayPayload,
  publishCustomerDisplayState,
  subscribeCustomerDisplaySyncRequests,
} from '../lib/customerDisplayChannel';
import {
  computeWarrantyExpiryDate,
  loadDiningTables,
  loadModifierGroups,
  loadProductVariants,
  loadSerialUnits,
  saveDiningTables,
  saveSerialUnits,
} from '../lib/extensionsStore';
import { PosExtensionPickerModal, type PosExtensionSelection } from '../components/pos/PosExtensionPickerModal';
import {
  saveExtensionDocCloud,
  subscribeExtensionDocCloud,
} from '../services/extensionsCloudService';
import { triggerBusinessWebhook } from '../services/webhookClient';
import type {
  DiningTable,
  ModifierGroup,
  ProductVariant,
  SerialUnitRecord,
} from '../types/extensions';
import {
  computeBomCostAndAvailability,
  computeBundleCostMarginAndAvailability,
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
  variantId?: string;
  modifierSelections?: Array<{ groupId: string; optionId: string }>;
  serialIds?: string[];
  serialNumbers?: string[];
}

export function PosTerminalPage() {
  const {
    userProfile,
    userRole,
    organization,
    activeBranchId,
    activeBranch,
    devicePin,
    isDevicePinLocked,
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
  } = useCoreData();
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
  const pinnedTerminalInBranch = useMemo(
    () =>
      devicePin && devicePin.branchId === activeBranchId
        ? branchTerminals.find((t) => t.terminalId === devicePin.terminalId) || null
        : null,
    [branchTerminals, devicePin, activeBranchId]
  );

  const [selectedTerminalId, setSelectedTerminalId] = useState('');
  useEffect(() => {
    if (pinnedTerminalInBranch && (isDevicePinLocked || !branchTerminals.some((t) => t.terminalId === selectedTerminalId))) {
      if (selectedTerminalId !== pinnedTerminalInBranch.terminalId) {
        setSelectedTerminalId(pinnedTerminalInBranch.terminalId);
      }
      return;
    }
    if (branchTerminals.length > 0 && !branchTerminals.some((t) => t.terminalId === selectedTerminalId)) {
      setSelectedTerminalId(branchTerminals[0].terminalId);
    } else if (branchTerminals.length === 0) {
      setSelectedTerminalId('');
    }
  }, [branchTerminals, isDevicePinLocked, pinnedTerminalInBranch, selectedTerminalId]);

  const [barcodeInput, setBarcodeInput] = useState('');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedSubcategory, setSelectedSubcategory] = useState<string>('all');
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
    const orgId = organization?.organizationId;
    if (!restaurantOrderDetailsActive || !orgId) {
      setBranchDiningTables([]);
      return;
    }
    const targetBranch = activeBranchId || 'main';
    let active = true;
    const apply = (all: DiningTable[]) => {
      if (active) setBranchDiningTables(all.filter((t) => t.branchId === targetBranch));
    };
    apply(loadDiningTables(orgId));
    const unsub = subscribeExtensionDocCloud<DiningTable[]>(orgId, 'dining_tables', (t) => {
      if (Array.isArray(t)) apply(t);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [restaurantOrderDetailsActive, organization?.organizationId, activeBranchId]);

  const [extVariants, setExtVariants] = useState<ProductVariant[]>([]);
  const [extModifierGroups, setExtModifierGroups] = useState<ModifierGroup[]>([]);
  const [extSerialUnits, setExtSerialUnits] = useState<SerialUnitRecord[]>([]);
  const [extensionPickerState, setExtensionPickerState] = useState<{
    product: Product;
    explicitUnit?: ProductUnitConfig | null;
    explicitLocationId?: string;
    quantityToAdd: number;
    basePriceMinor: number;
    baseCostPriceMinor: number;
    variants: ProductVariant[];
    modifierGroups: ModifierGroup[];
    serialUnits: SerialUnitRecord[];
    initialVariantId?: string;
    initialSerialIds?: string[];
  } | null>(null);

  useEffect(() => {
    const orgId = organization?.organizationId;
    if (!orgId) {
      setExtVariants([]);
      setExtModifierGroups([]);
      setExtSerialUnits([]);
      return;
    }
    let active = true;
    const applyVariants = (list: ProductVariant[]) => {
      if (active) setExtVariants(list.filter((v) => v.status === 'active'));
    };
    const applyModifiers = (list: ModifierGroup[]) => {
      if (active) setExtModifierGroups(list.filter((g) => g.status === 'active'));
    };
    const applySerials = (list: SerialUnitRecord[]) => {
      if (active) setExtSerialUnits(list);
    };

    applyVariants(loadProductVariants(orgId));
    applyModifiers(loadModifierGroups(orgId));
    applySerials(loadSerialUnits(orgId));

    const unsubVariants = subscribeExtensionDocCloud<ProductVariant[]>(orgId, 'variants', (v) => {
      if (Array.isArray(v)) applyVariants(v);
    });
    const unsubModifiers = subscribeExtensionDocCloud<ModifierGroup[]>(orgId, 'modifiers', (m) => {
      if (Array.isArray(m)) applyModifiers(m);
    });
    const unsubSerials = subscribeExtensionDocCloud<SerialUnitRecord[]>(orgId, 'serial_units', (s) => {
      if (Array.isArray(s)) applySerials(s);
    });

    return () => {
      active = false;
      unsubVariants();
      unsubModifiers();
      unsubSerials();
    };
  }, [organization?.organizationId]);

  const cartSerialIds = useMemo(() => {
    const ids = new Set<string>();
    for (const line of cart) {
      if (Array.isArray(line.serialIds)) {
        for (const id of line.serialIds) ids.add(id);
      }
    }
    return ids;
  }, [cart]);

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
  const [clearedCartSnapshot, setClearedCartSnapshot] = useState<{
    cart: CartLine[];
    orderDiscountInput: string;
    orderNote: string;
    tableNumber: string;
    orderType: RestaurantOrderType;
    selectedCustomerId: string;
    loyaltyPointsInput: string;
    storeCreditInput: string;
    branchId: string;
  } | null>(null);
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
  const [showPosMoreMenu, setShowPosMoreMenu] = useState(false);
  const posMoreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showPosMoreMenu) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (posMoreMenuRef.current && !posMoreMenuRef.current.contains(event.target as Node)) {
        setShowPosMoreMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowPosMoreMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showPosMoreMenu]);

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

  // Sync parked/held orders across registers for current organization + branch
  const heldOrdersByBranchRef = useRef<Record<string, HeldOrderRecord[]>>({});
  useEffect(() => {
    const orgId = organization?.organizationId;
    if (!orgId || !activeBranchId) {
      setHeldOrders([]);
      return;
    }
    let active = true;
    const localInitial = loadHeldOrders(orgId, activeBranchId);
    heldOrdersByBranchRef.current = {
      ...heldOrdersByBranchRef.current,
      [activeBranchId]: localInitial,
    };
    setHeldOrders(localInitial);

    const applyMap = (raw: Record<string, HeldOrderRecord[]> | null | undefined) => {
      if (!active || !raw || typeof raw !== 'object') return;
      heldOrdersByBranchRef.current = raw;
      const list = Array.isArray(raw[activeBranchId]) ? raw[activeBranchId] : [];
      saveHeldOrders(orgId, activeBranchId, list);
      setHeldOrders(list);
    };

    const unsub = subscribeExtensionDocCloud<Record<string, HeldOrderRecord[]>>(
      orgId,
      'held_orders',
      applyMap
    );

    return () => {
      active = false;
      unsub();
    };
  }, [organization?.organizationId, activeBranchId]);

  const persistHeldOrders = useCallback(
    (next: HeldOrderRecord[]) => {
      setHeldOrders(next);
      const orgId = organization?.organizationId;
      if (orgId && activeBranchId) {
        saveHeldOrders(orgId, activeBranchId, next);
        const nextMap: Record<string, HeldOrderRecord[]> = {
          ...heldOrdersByBranchRef.current,
          [activeBranchId]: next,
        };
        heldOrdersByBranchRef.current = nextMap;
        void saveExtensionDocCloud(orgId, 'held_orders', nextMap).catch(() => {});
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

  const productSearchIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of effectiveProducts) {
      const unitCodes = (p.units || [])
        .filter((u) => u.isActive !== false && u.barcode)
        .map((u) => u.barcode!.toLowerCase())
        .join(' ');
      map.set(
        p.productId,
        `${p.name.toLowerCase()} ${p.sku.toLowerCase()} ${(p.barcode || '').toLowerCase()} ${unitCodes}`
      );
    }
    return map;
  }, [effectiveProducts]);

  const categoryCounts = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const byId = new Map<string, number>();
    let all = 0;
    for (const p of effectiveProducts) {
      if (!isProductAvailableAtBranch(p, activeBranchId)) continue;
      if (!normalizeProduct(p).canSell) continue;
      if (onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode)) {
        const avail = getProductAvailability(p);
        if (avail.trackStock && (!avail.hasRecord || avail.availableBaseQty <= 0)) {
          continue;
        }
      }
      if (q && !(productSearchIndex.get(p.productId) || '').includes(q)) continue;
      all += 1;
      if (p.categoryId) {
        byId.set(p.categoryId, (byId.get(p.categoryId) || 0) + 1);
      }
    }
    return { all, byId };
  }, [
    effectiveProducts,
    productSearchIndex,
    activeBranchId,
    deferredSearch,
    onlyStockedAtLocation,
    activeSellingLocation,
    isAllLocationsMode,
    getProductAvailability,
  ]);

  const categoryById = useMemo(
    () => buildCategoryMap(effectiveCategories),
    [effectiveCategories]
  );

  const activeSubcategoriesByParent = useMemo(() => {
    const map = new Map<string, typeof effectiveCategories>();
    for (const c of effectiveCategories) {
      if (c.status !== 'active') continue;
      const pid = getEffectiveParentId(c, categoryById);
      if (!pid) continue;
      const list = map.get(pid) || [];
      list.push(c);
      map.set(pid, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }
    return map;
  }, [effectiveCategories, categoryById]);

  const sellableCountByDirectCategory = useMemo(() => {
    const byId = new Map<string, number>();
    for (const p of effectiveProducts) {
      if (!p.categoryId) continue;
      if (!isProductAvailableAtBranch(p, activeBranchId)) continue;
      if (!normalizeProduct(p).canSell) continue;
      byId.set(p.categoryId, (byId.get(p.categoryId) || 0) + 1);
    }
    return byId;
  }, [effectiveProducts, activeBranchId]);

  const visiblePosCategories = useMemo(() => {
    return getTopLevelCategories(effectiveCategories).filter((c) => {
      if (c.status !== 'active') return false;
      if ((sellableCountByDirectCategory.get(c.categoryId) || 0) > 0) return true;
      const kids = activeSubcategoriesByParent.get(c.categoryId) || [];
      return kids.some((k) => (sellableCountByDirectCategory.get(k.categoryId) || 0) > 0);
    });
  }, [effectiveCategories, sellableCountByDirectCategory, activeSubcategoriesByParent]);

  const activeParentCategory = useMemo(
    () =>
      selectedCategory === 'all'
        ? null
        : visiblePosCategories.find((c) => c.categoryId === selectedCategory) || null,
    [selectedCategory, visiblePosCategories]
  );

  const activeParentSubcategories = useMemo(() => {
    if (selectedCategory === 'all') return [];
    return getSubcategories(effectiveCategories, selectedCategory).filter(
      (c) => c.status === 'active' && (sellableCountByDirectCategory.get(c.categoryId) || 0) > 0
    );
  }, [selectedCategory, effectiveCategories, sellableCountByDirectCategory]);

  const parentRolledUpCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const parent of visiblePosCategories) {
      let total = categoryCounts.byId.get(parent.categoryId) || 0;
      const kids = activeSubcategoriesByParent.get(parent.categoryId) || [];
      for (const kid of kids) {
        total += categoryCounts.byId.get(kid.categoryId) || 0;
      }
      map.set(parent.categoryId, total);
    }
    return map;
  }, [visiblePosCategories, categoryCounts.byId, activeSubcategoriesByParent]);

  useEffect(() => {
    if (
      selectedCategory !== 'all' &&
      !visiblePosCategories.some((c) => c.categoryId === selectedCategory)
    ) {
      setSelectedCategory('all');
      setSelectedSubcategory('all');
    }
  }, [selectedCategory, visiblePosCategories]);

  useEffect(() => {
    if (
      selectedSubcategory !== 'all' &&
      !activeParentSubcategories.some((c) => c.categoryId === selectedSubcategory)
    ) {
      setSelectedSubcategory('all');
    }
  }, [selectedSubcategory, activeParentSubcategories]);

  const activeCategoryMatchIds = useMemo(() => {
    if (selectedCategory === 'all') return null;
    if (selectedSubcategory !== 'all') {
      return new Set<string>([selectedSubcategory]);
    }
    const ids = new Set<string>([selectedCategory]);
    for (const kid of activeParentSubcategories) {
      ids.add(kid.categoryId);
    }
    return ids;
  }, [selectedCategory, selectedSubcategory, activeParentSubcategories]);

  const branchProducts = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return effectiveProducts.filter((p) => {
      if (!isProductAvailableAtBranch(p, activeBranchId)) return false;
      if (!normalizeProduct(p).canSell) return false;
      if (activeCategoryMatchIds && (!p.categoryId || !activeCategoryMatchIds.has(p.categoryId))) {
        return false;
      }
      if (onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode)) {
        const avail = getProductAvailability(p);
        if (avail.trackStock && (!avail.hasRecord || avail.availableBaseQty <= 0)) {
          return false;
        }
      }
      if (!q) return true;
      return (productSearchIndex.get(p.productId) || '').includes(q);
    });
  }, [
    effectiveProducts,
    productSearchIndex,
    activeBranchId,
    activeCategoryMatchIds,
    deferredSearch,
    onlyStockedAtLocation,
    activeSellingLocation,
    isAllLocationsMode,
    getProductAvailability,
  ]);

  const cartQtyByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      map.set(
        line.product.productId,
        roundStockQty((map.get(line.product.productId) || 0) + line.quantity, 4)
      );
    }
    return map;
  }, [cart]);

  const highlightedCatalogProductId = useMemo(() => {
    if (!highlightedProductId) return null;
    return cart.find((line) => line.lineKey === highlightedProductId)?.product.productId || null;
  }, [cart, highlightedProductId]);

  const highlightCartProduct = useCallback((lineKey: string) => {
    setHighlightedProductId(lineKey);
    window.setTimeout(() => {
      setHighlightedProductId((prev) => (prev === lineKey ? null : prev));
    }, 1400);
  }, []);

      const commitExtensionSelection = (
        product: Product,
        explicitUnit: ProductUnitConfig | null | undefined,
        explicitLocationId: string | undefined,
        selection: PosExtensionSelection
      ): { ok: boolean; reason?: string; unitCode?: string; unitPriceMinor?: number } => {
        const norm = normalizeProduct(product);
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
        const unitCfg = resolveUnitConfigForProduct(
          product,
          explicitUnit?.unitCode,
          activeBranchId,
          inv || null
        );
        const addQty = Math.max(1, selection.quantity);
        const modKey = selection.selectedModifiers
          .map((m) => m.optionId)
          .sort()
          .join(',');
        const serialKey = selection.selectedSerials
          .map((s) => s.serialId)
          .sort()
          .join(',');
        const extSuffix = [
          selection.variant?.variantId || '',
          modKey,
          serialKey,
        ]
          .filter(Boolean)
          .join('|');
        const lineKey = [
          product.productId,
          unitCfg.unitCode,
          targetLocId || '',
          extSuffix,
        ]
          .filter(Boolean)
          .join('::');

        const currentCart = cartRef.current;
        const existing = serialKey ? undefined : currentCart.find((c) => c.lineKey === lineKey);
        const nextLineQty = roundStockQty(
          (existing?.quantity || 0) + addQty,
          norm.allowDecimalQty ? 4 : 0
        );
        const otherLinesBaseQty = currentCart
          .filter(
            (c) =>
              c.product.productId === product.productId &&
              (c.locationId || '') === (targetLocId || '') &&
              c.lineKey !== lineKey
          )
          .reduce((s, c) => s + c.quantity * c.conversionFactor, 0);
        const nextTotalBaseQty = roundStockQty(
          otherLinesBaseQty + nextLineQty * unitCfg.conversionFactor,
          4
        );
        if (avail.trackStock && !locAllowNegative && nextTotalBaseQty > avail.availableBaseQty) {
          const reason = `Only ${avail.availableBaseQty} ${norm.baseUnit} of ${product.name} available at ${targetLocName || 'this location'} (requested ${nextTotalBaseQty} ${norm.baseUnit}).`;
          notify('error', 'Insufficient Stock', reason);
          return { ok: false, reason };
        }

        const unitPriceMinor = selection.finalUnitPriceMinor;
        const costPriceMinor =
          selection.finalCostPriceMinor ?? Math.round(avail.unitCostBaseMinor * unitCfg.conversionFactor);
        const minQty = unitCfg.minSellQty && unitCfg.minSellQty > 0 ? unitCfg.minSellQty : 1;

        const nextCart = existing
          ? currentCart.map((c) =>
              c.lineKey === lineKey
                ? {
                    ...c,
                    quantity: nextLineQty,
                    unitPriceMinor,
                    costPriceMinor,
                    itemNote: selection.labelSuffix || c.itemNote,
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
                itemNote: selection.labelSuffix || undefined,
                variantId: selection.variant?.variantId,
                modifierSelections:
                  selection.selectedModifiers.length > 0
                    ? selection.selectedModifiers.map((m) => ({
                        groupId: m.groupId,
                        optionId: m.optionId,
                      }))
                    : undefined,
                serialIds:
                  selection.selectedSerials.length > 0
                    ? selection.selectedSerials.map((s) => s.serialId)
                    : undefined,
                serialNumbers:
                  selection.selectedSerials.length > 0
                    ? selection.selectedSerials.map((s) => s.serialNumber)
                    : undefined,
              },
            ];

        cartRef.current = nextCart;
        setCart(nextCart);
        highlightCartProduct(lineKey);
        return { ok: true, unitCode: unitCfg.unitCode, unitPriceMinor };
      };

      const addProductToCart = useCallback(
        (
          product: Product,
          quantityToAdd = 1,
          explicitUnit?: ProductUnitConfig | null,
          explicitLocationId?: string,
          bypassExtensionPicker = false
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

          if (!bypassExtensionPicker) {
            const matchingVariants = extVariants.filter(
              (v) => v.productId === product.productId && v.status === 'active'
            );
            const matchingModifierGroups = extModifierGroups.filter(
              (g) =>
                g.status === 'active' &&
                g.linkedProductIds.includes(product.productId) &&
                g.options.length > 0
            );
            const matchingSerials = extSerialUnits.filter(
              (s) =>
                s.productId === product.productId &&
                s.branchId === (activeBranchId || s.branchId) &&
                s.status === 'in_stock' &&
                !cartSerialIds.has(s.serialId)
            );
            if (
              matchingVariants.length > 0 ||
              matchingModifierGroups.length > 0 ||
              matchingSerials.length > 0
            ) {
              const basePriceMinor = getUnitPriceForTier(product, inv, priceTier, unitCfg);
              const baseCostPriceMinor = Math.round(
                avail.unitCostBaseMinor * unitCfg.conversionFactor
              );
              setExtensionPickerState({
                product,
                explicitUnit,
                explicitLocationId,
                quantityToAdd,
                basePriceMinor,
                baseCostPriceMinor,
                variants: matchingVariants,
                modifierGroups: matchingModifierGroups,
                serialUnits: matchingSerials,
              });
              return { ok: true, unitCode: unitCfg.unitCode, unitPriceMinor: basePriceMinor };
            }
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
          extVariants,
          extModifierGroups,
          extSerialUnits,
          cartSerialIds,
        ]
      );

  const processScannedCode = useCallback(
    (rawInput: string): boolean => {
      const { code, quantity } = parseScanInput(rawInput, scannerConfig);
      if (!code) return false;

      const codeUpper = code.trim().toUpperCase();
      const matchedVariant = extVariants.find(
        (v) =>
          v.status === 'active' &&
          ((v.barcode && v.barcode.trim().toUpperCase() === codeUpper) ||
            v.sku.trim().toUpperCase() === codeUpper)
      );
      const matchedSerial = !matchedVariant
        ? extSerialUnits.find(
            (s) =>
              s.status === 'in_stock' &&
              s.branchId === (activeBranchId || s.branchId) &&
              !cartSerialIds.has(s.serialId) &&
              (s.serialNumber.trim().toUpperCase() === codeUpper ||
                (s.imei2 && s.imei2.trim().toUpperCase() === codeUpper))
          )
        : undefined;

      if (matchedVariant || matchedSerial) {
        const targetProductId = matchedVariant?.productId || matchedSerial?.productId;
        const matchedExtProduct = effectiveProducts.find((p) => p.productId === targetProductId);
        if (matchedExtProduct) {
          const matchingVariants = extVariants.filter(
            (v) => v.productId === matchedExtProduct.productId && v.status === 'active'
          );
          const matchingModifierGroups = extModifierGroups.filter(
            (g) =>
              g.status === 'active' &&
              g.linkedProductIds.includes(matchedExtProduct.productId) &&
              g.options.length > 0
          );
          const matchingSerials = extSerialUnits.filter(
            (s) =>
              s.productId === matchedExtProduct.productId &&
              s.branchId === (activeBranchId || s.branchId) &&
              s.status === 'in_stock' &&
              !cartSerialIds.has(s.serialId)
          );
          const targetLoc = resolveTargetLocationForProduct(matchedExtProduct);
          const inv = targetLoc?.locationId
            ? perLocationInventoryMap.get(matchedExtProduct.productId)?.get(targetLoc.locationId)
            : inventoryByProduct.get(matchedExtProduct.productId);
          const avail = targetLoc?.locationId
            ? getProductAvailabilityForLocation(matchedExtProduct, targetLoc.locationId)
            : getProductAvailability(matchedExtProduct);
          const unitCfg = resolveUnitConfigForProduct(
            matchedExtProduct,
            undefined,
            activeBranchId,
            inv || null
          );
          const basePriceMinor = getUnitPriceForTier(matchedExtProduct, inv, priceTier, unitCfg);
          const baseCostPriceMinor = Math.round(avail.unitCostBaseMinor * unitCfg.conversionFactor);

          setExtensionPickerState({
            product: matchedExtProduct,
            quantityToAdd: quantity,
            basePriceMinor,
            baseCostPriceMinor,
            variants: matchingVariants,
            modifierGroups: matchingModifierGroups,
            serialUnits: matchingSerials,
            initialVariantId: matchedVariant?.variantId,
            initialSerialIds: matchedSerial ? [matchedSerial.serialId] : undefined,
          });
          if (soundEnabled) playScannerTone('success');
          setLastScan({
            status: 'success',
            code,
            message: matchedVariant
              ? `Matched variant ${matchedVariant.sku} — confirm options to add.`
              : `Matched S/N ${matchedSerial?.serialNumber} — confirm options to add.`,
            timestamp: Date.now(),
          });
          return true;
        }
      }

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
      extVariants,
      extModifierGroups,
      extSerialUnits,
      cartSerialIds,
      resolveTargetLocationForProduct,
      perLocationInventoryMap,
      inventoryByProduct,
      getProductAvailabilityForLocation,
      getProductAvailability,
      getUnitPriceForTier,
      priceTier,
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
    Boolean(extensionPickerState) ||
    Boolean(pinModalContext) ||
    Boolean(receiptSale);

  const openPaymentModalRef = useRef<() => void>(() => {});
  const confirmPaymentFromShortcutRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!confirmClearCart) return;
    const t = window.setTimeout(() => setConfirmClearCart(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmClearCart]);

  useEffect(() => {
    if (!clearedCartSnapshot) return;
    const t = window.setTimeout(() => setClearedCartSnapshot(null), 10000);
    return () => window.clearTimeout(t);
  }, [clearedCartSnapshot]);

  useEffect(() => {
    if (cart.length > 0 && clearedCartSnapshot) {
      setClearedCartSnapshot(null);
    }
  }, [cart.length, clearedCartSnapshot]);

  useEffect(() => {
    if (clearedCartSnapshot && clearedCartSnapshot.branchId !== activeBranchId) {
      setClearedCartSnapshot(null);
    }
  }, [activeBranchId, clearedCartSnapshot]);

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
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === 'F3') {
        e.preventDefault();
        setMobileTab('catalog');
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
        return;
      }

      if (e.key === 'F4' && !anyModalOpen && cartRef.current.length > 0) {
        e.preventDefault();
        setShowHoldModal(true);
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

      if ((e.key === 'F8' || e.key === 'F9') && !anyModalOpen && cartRef.current.length > 0) {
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
    const prev = cartRef.current;
    const target = prev.find((c) => c.lineKey === lineKey);
    if (!target) return;
    const norm = normalizeProduct(target.product);
    const next = roundStockQty(target.quantity + delta, norm.allowDecimalQty ? 4 : 0);
    if (next <= 0) {
      const nextCart = prev.filter((c) => c.lineKey !== lineKey);
      cartRef.current = nextCart;
      setCart(nextCart);
      return;
    }
    if (next < target.minSellQty) {
      notify('info', 'Minimum Quantity', `Minimum selling quantity for ${target.unitCode} is ${target.minSellQty}.`);
      return;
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
      return;
    }
    const nextCart = prev.map((c) => (c.lineKey === lineKey ? { ...c, quantity: next } : c));
    cartRef.current = nextCart;
    setCart(nextCart);
  };

  const setCartLineQty = (lineKey: string, rawQtyStr: string) => {
    const parsed = Number.parseFloat(rawQtyStr);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    const prev = cartRef.current;
    let toastMessage: string | null = null;
    const nextCart = prev.map((c) => {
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
        toastMessage = `Only ${c.availableStock} ${norm.baseUnit} available at ${c.locationName || 'this location'}.`;
        return { ...c, quantity: norm.allowDecimalQty ? maxLineQty : Math.max(1, Math.floor(maxLineQty)) };
      }
      return { ...c, quantity: safeQty };
    });
    cartRef.current = nextCart;
    setCart(nextCart);
    if (toastMessage) {
      notify('error', 'Stock Limit Reached', toastMessage);
    }
  };

  const changeCartLineUnit = (lineKey: string, nextUnitCode: string) => {
    const prev = cartRef.current;
    const target = prev.find((c) => c.lineKey === lineKey);
    if (!target) return;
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
      return;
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

    const nextCart = existingTarget
      ? prev
          .filter((c) => c.lineKey !== lineKey)
          .map((c) => (c.lineKey === nextLineKey ? updated : c))
      : prev.map((c) => (c.lineKey === lineKey ? updated : c));
    cartRef.current = nextCart;
    setCart(nextCart);
  };

  const changeCartLineLocation = (lineKey: string, nextLocationId: string) => {
    const nextLoc = branchLocations.find((l) => l.locationId === nextLocationId);
    if (!nextLoc) return;
    const prev = cartRef.current;
    const target = prev.find((c) => c.lineKey === lineKey);
    if (!target || target.locationId === nextLocationId) return;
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
      return;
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
      return;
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
    const nextCart = existingTarget
      ? prev
          .filter((c) => c.lineKey !== lineKey)
          .map((c) => (c.lineKey === nextLineKey ? updated : c))
      : prev.map((c) => (c.lineKey === lineKey ? updated : c));
    cartRef.current = nextCart;
    setCart(nextCart);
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
        paymentBreakdown: buildNetPaymentBreakdown({
          tenderEntries: payments,
          changeMinor: Math.max(0, totalTenderedMinor - totals.totalMinor),
        }),
        paymentStatus: 'paid',
        saleStatus: 'completed',
        createdAt: new Date(),
      };

      const offlineSoldSerialIds = new Set<string>();
      for (const line of cart) {
        if (Array.isArray(line.serialIds)) {
          for (const sid of line.serialIds) offlineSoldSerialIds.add(sid);
        }
      }
      if (offlineSoldSerialIds.size > 0) {
        const currentSerials = loadSerialUnits(organization.organizationId);
        const baseSerials = currentSerials.length > 0 ? currentSerials : extSerialUnits;
        let serialsChanged = false;
        const nextSerials = baseSerials.map((unit) => {
          if (!offlineSoldSerialIds.has(unit.serialId)) return unit;
          serialsChanged = true;
          return {
            ...unit,
            status: 'sold' as const,
            soldAtIso: queuedAtIso,
            saleId: offlineSaleId,
            transactionNumber: provisionalNumber,
            customerId: custId,
            customerName: custName,
            warrantyExpiresAt: computeWarrantyExpiryDate(queuedAtIso, unit.warrantyMonths),
            notes: unit.notes ? `${unit.notes} | Offline queued` : 'Offline queued',
            updatedAtIso: queuedAtIso,
          };
        });
        if (serialsChanged) {
          saveSerialUnits(organization.organizationId, nextSerials);
          setExtSerialUnits(nextSerials);
        }
      }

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
          ...(c.variantId ? { variantId: c.variantId } : {}),
          ...(c.modifierSelections && c.modifierSelections.length > 0
            ? { modifierSelections: c.modifierSelections }
            : {}),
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
        paymentBreakdown:
          res.paymentBreakdown && res.paymentBreakdown.length > 0
            ? res.paymentBreakdown
            : buildNetPaymentBreakdown({
                tenderEntries: [
                  ...payments,
                  ...(appliedStoreCreditMinor > 0
                    ? [{ method: 'store_credit' as const, amountMinor: appliedStoreCreditMinor, reference: 'STORE-CREDIT' }]
                    : []),
                ],
                changeMinor: res.changeMinor,
                giftCardUsedMinor: res.giftCardUsedMinor,
                giftCardCode: res.giftCardCode,
                creditBalanceMinor: res.creditBalanceMinor,
              }),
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
          showPlatformAttribution: Boolean(entitlements.inTrial),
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
          void saveExtensionDocCloud(organization.organizationId, 'dining_tables', nextOrgTables).catch(() => {});
        }
      }

      const soldSerialIds = new Set<string>();
      for (const line of cart) {
        if (Array.isArray(line.serialIds)) {
          for (const sid of line.serialIds) soldSerialIds.add(sid);
        }
      }
      if (soldSerialIds.size > 0) {
        const soldAtIso = new Date().toISOString();
        const currentSerials = loadSerialUnits(organization.organizationId);
        const baseSerials = currentSerials.length > 0 ? currentSerials : extSerialUnits;
        let serialsChanged = false;
        const nextSerials = baseSerials.map((unit) => {
          if (!soldSerialIds.has(unit.serialId)) return unit;
          serialsChanged = true;
          return {
            ...unit,
            status: 'sold' as const,
            soldAtIso,
            saleId: syntheticSale.saleId,
            transactionNumber: syntheticSale.transactionNumber,
            customerId: cust?.customerId,
            customerName: cust?.fullName,
            customerPhone: cust?.phone,
            warrantyExpiresAt: computeWarrantyExpiryDate(soldAtIso, unit.warrantyMonths),
            updatedAtIso: soldAtIso,
          };
        });
        if (serialsChanged) {
          saveSerialUnits(organization.organizationId, nextSerials);
          setExtSerialUnits(nextSerials);
          void saveExtensionDocCloud(organization.organizationId, 'serial_units', nextSerials).catch(() => {});
        }
      }

      triggerBusinessWebhook({
        organizationId: organization.organizationId,
        event: 'sale.completed',
        payload: {
          saleId: syntheticSale.saleId,
          transactionNumber: syntheticSale.transactionNumber,
          branchId: syntheticSale.branchId,
          paymentMethod: syntheticSale.paymentMethod,
          totalMinor: syntheticSale.totalMinor,
          itemCount: res.items.length,
        },
      });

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
    <div className="flex flex-col gap-2 lg:h-[calc(100dvh-4.75rem)] lg:overflow-hidden">
      {/* Mobile / Portrait-Tablet Segmented Switcher (< lg) */}
      <div className="lg:hidden bg-[#F1F5FA] dark:bg-[#111C2E] border border-[#CFDCEB] dark:border-slate-800 rounded-xl shadow-xs p-1 grid grid-cols-2 gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setMobileTab('catalog')}
          className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            mobileTab === 'catalog'
              ? 'bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white shadow-sm shadow-blue-700/25'
              : 'text-[#334155] dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-800'
          }`}
        >
          Catalog ({branchProducts.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('cart')}
          className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
            mobileTab === 'cart'
              ? 'bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white shadow-sm shadow-blue-700/25'
              : 'text-[#0F1F38] dark:text-white hover:bg-white/80 dark:hover:bg-slate-800'
          }`}
        >
          Cart ({totalCartItems}) · {formatMoney(totals.totalMinor, sym)}
        </button>
      </div>

      {/* No Active Shift Alert */}
      {!activeCashSession && (
        <div className="shrink-0 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-amber-900 dark:text-amber-100">
            No active cash shift at <strong>{activeBranch?.branchName}</strong>. Open a shift to accept cash.
          </p>
          <Link
            to="/cash-register"
            className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
          >
            Open Shift
          </Link>
        </div>
      )}

      {/* Full-Width Option 2 Top Command Bar */}
      <div className="bg-gradient-to-r from-[#0F1F38] via-[#152A4A] to-[#1E3556] dark:bg-none dark:bg-[#111C2E] border border-[#1E3A5F] dark:border-slate-800 rounded-xl shadow-[0_4px_14px_-6px_rgba(15,31,56,0.45)] px-2.5 py-1.5 shrink-0 relative z-20 flex flex-wrap xl:flex-nowrap items-center justify-between gap-2">
        {/* Left: Terminal + Selling Location */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0 shrink-0">
          {branchTerminals.length > 0 ? (
            <div className="inline-flex items-center gap-1.5 min-w-0">
              <span className="w-7 h-7 rounded-lg bg-[#2563EB] dark:bg-blue-950/60 text-white dark:text-blue-400 shadow-sm shadow-blue-950/40 flex items-center justify-center shrink-0">
                <Monitor className="w-3.5 h-3.5" />
              </span>
              {isDevicePinLocked && pinnedTerminalInBranch ? (
                <span
                  title={`This device is pinned to ${pinnedTerminalInBranch.terminalCode} · ${pinnedTerminalInBranch.name}`}
                  className="inline-flex items-center h-8 px-2.5 text-[11.5px] font-semibold bg-white/95 dark:bg-blue-950/50 rounded-lg text-[#1D4ED8] dark:text-blue-200 truncate max-w-[190px]"
                >
                  {pinnedTerminalInBranch.terminalCode} · {pinnedTerminalInBranch.name} (Pinned)
                </span>
              ) : (
                <select
                  aria-label="Active POS Terminal"
                  value={selectedTerminalId}
                  onChange={(e) => setSelectedTerminalId(e.target.value)}
                  className="h-8 px-2 text-[11.5px] font-semibold bg-white/95 dark:bg-[#0B1320] border border-white/30 dark:border-slate-700 rounded-lg text-[#0F1F38] dark:text-white max-w-[175px] truncate focus:outline-none focus:ring-2 focus:ring-blue-400/50 focus:border-[#60A5FA]"
                >
                  {branchTerminals.map((t) => (
                    <option key={t.terminalId} value={t.terminalId}>
                      {t.terminalCode} · {t.name}
                      {pinnedTerminalInBranch?.terminalId === t.terminalId ? ' (Pinned)' : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white shrink-0">
              <span className="w-7 h-7 rounded-lg bg-[#2563EB] dark:bg-blue-950/60 text-white dark:text-blue-400 shadow-sm shadow-blue-950/40 flex items-center justify-center">
                <Barcode className="w-3.5 h-3.5" />
              </span>
              POS
            </span>
          )}

          {branchLocations.length > 0 && (
            <>
              <span className="hidden sm:block h-4 w-px bg-white/20 dark:bg-slate-700/80 shrink-0" aria-hidden="true" />
              <div className="inline-flex items-center gap-1.5 min-w-0">
                <MapPin className="w-3.5 h-3.5 text-[#2DD4BF] dark:text-[#0D9488] shrink-0" />
                {canOverrideLocation && branchLocations.length > 1 ? (
                <select
                  aria-label="Active Selling Location"
                  value={
                    isAllLocationsMode
                      ? ALL_SELLABLE_LOCATIONS_VALUE
                      : activeSellingLocation?.locationId || ''
                  }
                  onChange={(e) => setSelectedLocationOverride(e.target.value)}
                  className="h-8 px-2 text-[11px] font-semibold bg-white/95 dark:bg-[#0B1320] border border-white/30 dark:border-slate-700 rounded-lg text-[#0F1F38] dark:text-white max-w-[165px] truncate focus:outline-none focus:ring-2 focus:ring-teal-400/50 focus:border-[#2DD4BF]"
                >
                  <option value={ALL_SELLABLE_LOCATIONS_VALUE}>
                    All Locations ({branchLocations.length})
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
                  className="inline-flex items-center h-8 px-2.5 text-[11px] font-semibold bg-white/95 dark:bg-[#0B1320] border border-white/30 dark:border-slate-700 rounded-lg text-[#0F1F38] dark:text-white truncate max-w-[150px]"
                >
                  {activeSellingLocation.name}
                </span>
              ) : null}
              </div>
            </>
          )}

          {devicePin && devicePin.branchId !== activeBranchId && !hasPermission('branches.manage') && (
            <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-lg text-amber-950 dark:text-amber-200 whitespace-nowrap">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              Pinned: {devicePin.branchName}
            </span>
          )}
        </div>

        {/* Right: Sync Badge, Held, Shift, More Popover */}
        <div className="flex items-center gap-1.5 shrink-0">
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
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
              heldOrders.length > 0
                ? 'bg-amber-100 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-200 dark:hover:bg-amber-900/50'
                : 'bg-white/12 dark:bg-[#0B1320] border-white/20 dark:border-slate-700 text-slate-100 dark:text-slate-200 hover:bg-white/20 dark:hover:bg-slate-800'
            }`}
          >
            <PauseCircle
              className={`w-3.5 h-3.5 ${
                heldOrders.length > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-blue-200 dark:text-slate-400'
              }`}
            />
            Held ({heldOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setShowShiftDrawer(true)}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
              activeCashSession
                ? 'bg-teal-500/20 dark:bg-[#0B1320] border-teal-300/40 dark:border-slate-700 text-white dark:text-slate-100 hover:bg-teal-500/30 dark:hover:border-[#0D9488]/60 dark:hover:bg-teal-950/40'
                : 'bg-white/10 dark:bg-[#0B1320] border-white/20 dark:border-slate-700 text-slate-200 dark:text-slate-400 hover:bg-white/20 dark:hover:bg-slate-800'
            }`}
            title={
              systemSettings?.blindCloseEnabled
                ? 'Blind Close Mode active — expected balance hidden'
                : 'View active cash shift drawer balance'
            }
          >
            <Wallet
              className={`w-3.5 h-3.5 ${
                activeCashSession ? 'text-[#5EEAD4] dark:text-teal-400' : 'text-slate-300 dark:text-slate-400'
              }`}
            />
            <span className="tabular-nums">
              {activeCashSession
                ? systemSettings?.blindCloseEnabled
                  ? 'Shift Open'
                  : formatMoney(activeCashSession.expectedClosingBalanceMinor, sym)
                : 'No Shift'}
            </span>
          </button>

          {/* More (⋯) Popover Menu */}
          <div className="relative" ref={posMoreMenuRef}>
            <button
              type="button"
              onClick={() => setShowPosMoreMenu((prev) => !prev)}
              aria-haspopup="menu"
              aria-expanded={showPosMoreMenu}
              aria-label="More POS options"
              title="Receipts, scanner, display & shortcuts"
              className={`inline-flex items-center justify-center h-8 w-8 rounded-lg border transition-colors ${
                showPosMoreMenu
                  ? 'bg-[#2563EB] border-[#60A5FA] text-white'
                  : 'bg-white/12 dark:bg-[#0B1320] border-white/20 dark:border-slate-700 text-white dark:text-slate-200 hover:bg-white/22 dark:hover:bg-slate-800 dark:hover:text-[#2563EB]'
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {showPosMoreMenu && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1.5 w-64 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0F172A] shadow-xl p-1.5 z-50 space-y-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowPosMoreMenu(false);
                    setShowRecentReceipts(true);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#0F172A] dark:text-slate-100 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Receipt className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    Recent Receipts
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    updateScannerConfig((prev) => ({ ...prev, wedgeEnabled: !prev.wedgeEnabled }))
                  }
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#0F172A] dark:text-slate-100 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
                  title="Capture rapid input bursts from USB/Bluetooth hardware barcode scanners anywhere on this page"
                >
                  <span className="inline-flex items-center gap-2">
                    <Zap className={`w-3.5 h-3.5 ${wedgeEnabled ? 'text-cyan-500 dark:text-cyan-400' : 'text-[#64748B]'}`} />
                    Auto-Scan
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      wedgeEnabled
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-[#64748B] dark:text-slate-400'
                    }`}
                  >
                    {wedgeEnabled ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowPosMoreMenu(false);
                    setShowScannerConfig(true);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#0F172A] dark:text-slate-100 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                    Scanner Settings
                  </span>
                  <span className="tabular-nums text-[10px] font-semibold text-[#64748B]">
                    {scannerConfig.interKeyDelayMs}ms
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    updateScannerConfig((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }))
                  }
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#0F172A] dark:text-slate-100 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    {soundEnabled ? (
                      <Volume2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-[#DC2626] dark:text-red-400" />
                    )}
                    Sound Beep
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      soundEnabled
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-[#16A34A] dark:text-emerald-300'
                        : 'bg-red-50 dark:bg-red-950/60 text-[#DC2626] dark:text-red-300'
                    }`}
                  >
                    {soundEnabled ? 'ON' : 'OFF'}
                  </span>
                </button>

                <a
                  role="menuitem"
                  href={
                    organization?.organizationId && activeBranchId
                      ? `/customer-display?org=${encodeURIComponent(organization.organizationId)}&branch=${encodeURIComponent(activeBranchId)}`
                      : '/customer-display'
                  }
                  target="_blank"
                  rel="noopener"
                  onClick={() => {
                    setShowPosMoreMenu(false);
                    const current = latestCustomerDisplayPayloadRef.current;
                    if (current) {
                      publishCustomerDisplayState(
                        { ...current, updatedAt: Date.now() },
                        { immediateServerSync: true }
                      );
                    }
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#0F172A] dark:text-slate-100 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <ExternalLink className="w-3.5 h-3.5 text-[#0D9488]" />
                    Customer Screen
                  </span>
                </a>

                <div className="pt-1.5 mt-1 border-t border-[#E2E8F0] dark:border-slate-700/80 px-1.5 pb-1 space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-slate-400">
                    Shortcuts
                  </p>
                  <PosShortcutBar
                    hasCartItems={cart.length > 0}
                    canPay={!entitlementsLoading && entitlements ? entitlements.isOperational : true}
                    onSearch={() => {
                      setShowPosMoreMenu(false);
                      setMobileTab('catalog');
                      searchInputRef.current?.focus();
                      searchInputRef.current?.select();
                    }}
                    onScan={() => {
                      setShowPosMoreMenu(false);
                      setMobileTab('catalog');
                      barcodeInputRef.current?.focus();
                      barcodeInputRef.current?.select();
                    }}
                    onHold={() => {
                      setShowPosMoreMenu(false);
                      if (cart.length > 0) setShowHoldModal(true);
                    }}
                    onPay={() => {
                      setShowPosMoreMenu(false);
                      if (cart.length > 0) openPaymentModal();
                    }}
                    anyModalOpen={anyModalOpen}
                    onCloseModal={() => {
                      setShowPosMoreMenu(false);
                      setShowPayment(false);
                      setShowNewCustomer(false);
                      setShowCameraScanner(false);
                      setShowScannerConfig(false);
                      setShowHoldModal(false);
                      setShowHeldOrders(false);
                      setShowRecentReceipts(false);
                      setShowShiftDrawer(false);
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Three-Zone Full-Screen Touch Register Body */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-2.5 lg:gap-3">
        {/* Zone 1 (Desktop lg+): Vertical Touch Category Rail */}
        <aside
          aria-label="Product categories"
          className="hidden lg:flex flex-col w-32 xl:w-36 shrink-0 lg:h-full lg:min-h-0 bg-[#EFF4FA] dark:bg-[#111C2E] border border-[#CFDCEB] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden"
        >
          <div className="px-2.5 py-2.5 bg-gradient-to-r from-[#0F1F38] to-[#1E3352] dark:bg-none border-b border-white/10 dark:border-slate-800 shrink-0 flex items-center justify-between gap-1">
            <span className="text-[11px] font-bold tracking-tight text-white dark:text-slate-300 truncate">
              Categories
            </span>
            <span className="text-[10px] font-semibold tabular-nums text-blue-100 dark:text-slate-400 shrink-0">
              {visiblePosCategories.length + 1}
            </span>
          </div>

          <div className="pos-scroll flex-1 min-h-0 overflow-y-auto p-1.5 space-y-0.5">
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('all');
                setSelectedSubcategory('all');
              }}
              title={`All (${categoryCounts.all})`}
              className={`w-full flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg text-left text-[11.5px] font-semibold transition-colors ${
                selectedCategory === 'all'
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white shadow-sm shadow-blue-700/25'
                  : 'text-[#1E3352] dark:text-slate-200 hover:bg-white/85 dark:hover:bg-slate-800'
              }`}
            >
              <span className="truncate">All</span>
              <span
                className={`text-[10px] tabular-nums font-semibold shrink-0 ${
                  selectedCategory === 'all'
                    ? 'text-blue-100'
                    : 'text-[#526987] dark:text-slate-400'
                }`}
              >
                {categoryCounts.all}
              </span>
            </button>

            {visiblePosCategories.map((c) => {
                const count = parentRolledUpCount.get(c.categoryId) || 0;
                const isSelected = selectedCategory === c.categoryId;
                return (
                  <button
                    key={c.categoryId}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(c.categoryId);
                      setSelectedSubcategory('all');
                    }}
                    title={`${c.name} (${count})`}
                    className={`w-full flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg text-left text-[11.5px] font-semibold transition-colors ${
                      isSelected
                        ? 'bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white shadow-sm shadow-blue-700/25'
                        : count === 0
                          ? 'text-[#64748B] dark:text-slate-500 opacity-60 hover:opacity-100 hover:bg-white/80 dark:hover:bg-slate-800'
                          : 'text-[#1E3352] dark:text-slate-300 hover:bg-white/85 dark:hover:bg-slate-800 hover:text-[#0F1F38] dark:hover:text-white'
                    }`}
                  >
                    <span className="truncate">{c.name}</span>
                    <span
                      className={`text-[10px] tabular-nums font-semibold shrink-0 ${
                        isSelected
                          ? 'text-blue-100'
                          : 'text-[#526987] dark:text-slate-500'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
          </div>

          <div className="p-1.5 border-t border-[#CFDCEB] dark:border-slate-800 shrink-0 space-y-1.5 bg-[#E6EDF6] dark:bg-slate-900/40">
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
                className={`w-full px-1.5 py-1.5 rounded-lg text-[10.5px] font-semibold border transition-colors cursor-pointer truncate ${
                  onlyStockedAtLocation
                    ? 'bg-[#0D9488] dark:bg-teal-950/60 border-[#0F766E] dark:border-teal-700 text-white dark:text-teal-300 shadow-xs'
                    : 'bg-white dark:bg-[#0B1320] border-[#C0D1E6] dark:border-slate-700 text-[#1E3352] dark:text-slate-300 hover:bg-[#F0F6FD] hover:border-[#2563EB]/50 dark:hover:text-white'
                }`}
              >
                In stock
              </button>
            )}
            <div className="grid grid-cols-2 gap-1 bg-[#D2E0F2] dark:bg-[#0B1320] border border-[#B9CBE2] dark:border-slate-700/80 p-0.5 rounded-lg">
              <button
                type="button"
                onClick={() => setMenuView('compact')}
                title="Compact grid view"
                aria-label="Compact product grid"
                className={`inline-flex items-center justify-center py-1.5 rounded-md text-[10.5px] font-semibold transition-colors ${
                  menuView === 'compact'
                    ? 'bg-[#2563EB] dark:bg-[#1E3352] text-white dark:text-blue-400 shadow-xs'
                    : 'text-[#334155] dark:text-slate-400 hover:text-[#0F1F38] dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setMenuView('list')}
                title="Dense list view"
                aria-label="Dense product list"
                className={`inline-flex items-center justify-center py-1.5 rounded-md text-[10.5px] font-semibold transition-colors ${
                  menuView === 'list'
                    ? 'bg-[#2563EB] dark:bg-[#1E3352] text-white dark:text-blue-400 shadow-xs'
                    : 'text-[#334155] dark:text-slate-400 hover:text-[#0F1F38] dark:hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </aside>

        {/* Zone 2: Wide Center Product Catalog */}
        <div
          className={`flex-1 min-w-0 flex flex-col gap-2 lg:min-h-0 lg:h-full ${
            mobileTab === 'cart' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Unified Barcode & Search Bar (single always-mounted refs for F2/F3) */}
          <div className="bg-[#F4F7FB] dark:bg-[#111C2E] border border-[#CFDCEB] dark:border-slate-800 rounded-xl shadow-xs p-2 space-y-2 shrink-0">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
              <form onSubmit={handleBarcodeSubmit} className="md:col-span-6 flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <Barcode className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={barcodeInputRef}
                    type="text"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="Scan barcode or 3*code"
                    autoComplete="off"
                    className="w-full h-9 pl-8 pr-9 text-xs font-mono bg-white dark:bg-[#0B1320] border border-[#C4D3E6] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B]/70 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-[#2563EB] transition-colors shadow-2xs"
                  />
                  {!barcodeInput && (
                    <kbd className="hidden sm:inline-block absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-[#1D4ED8] dark:text-slate-400 bg-[#EFF6FF] dark:bg-slate-800 border border-[#BFDBFE] dark:border-slate-700 rounded pointer-events-none">
                      F3
                    </kbd>
                  )}
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center h-9 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-blue-950/60 dark:hover:bg-blue-900/60 border border-[#1D4ED8]/80 dark:border-blue-800/70 active:scale-[0.98] text-white dark:text-blue-200 text-xs font-semibold shadow-sm shadow-blue-700/20 transition-colors whitespace-nowrap shrink-0"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setShowCameraScanner(true)}
                  className="inline-flex items-center justify-center gap-1 h-9 px-2.5 rounded-lg bg-[#ECFEFA] hover:bg-[#CCFBF1] dark:bg-slate-800/80 dark:hover:bg-slate-700/80 border border-[#5EEAD4] dark:border-slate-700 hover:border-[#0D9488] active:scale-[0.98] text-[#0F766E] dark:text-slate-200 dark:hover:text-blue-300 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                  title="Scan with camera"
                  aria-label="Scan barcode with camera"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Scan</span>
                </button>
              </form>
              <div className="md:col-span-6 relative">
                <Search className="w-3.5 h-3.5 text-[#0D9488] dark:text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search products by name, SKU, or barcode"
                  className="w-full h-9 pl-8 pr-9 text-xs bg-white dark:bg-[#0B1320] border border-[#C4D3E6] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B]/70 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-[#2563EB] transition-colors shadow-2xs"
                />
                {search ? (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear product search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md text-[#64748B] hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <kbd className="hidden sm:inline-block absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-[#0F766E] dark:text-slate-400 bg-[#F0FDFA] dark:bg-slate-800 border border-[#99F6E4] dark:border-slate-700 rounded pointer-events-none">
                    F2
                  </kbd>
                )}
              </div>
            </div>

            {/* Horizontal Categories (< lg only) */}
            <div className="flex lg:hidden items-center justify-between gap-2">
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setSelectedSubcategory('all');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    selectedCategory === 'all'
                      ? 'bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white shadow-xs'
                      : 'bg-white dark:bg-[#0B1320] border border-[#C4D3E6] dark:border-slate-700/80 text-[#1E3352] dark:text-slate-300'
                  }`}
                >
                  All ({categoryCounts.all})
                </button>
                {visiblePosCategories.map((c) => (
                    <button
                      key={c.categoryId}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(c.categoryId);
                        setSelectedSubcategory('all');
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        selectedCategory === c.categoryId
                          ? 'bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white shadow-xs'
                          : 'bg-white dark:bg-[#0B1320] border border-[#C4D3E6] dark:border-slate-700/80 text-[#1E3352] dark:text-slate-300'
                      }`}
                    >
                      {c.name} ({parentRolledUpCount.get(c.categoryId) || 0})
                    </button>
                  ))}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {(activeSellingLocation || isAllLocationsMode) && (
                  <button
                    type="button"
                    onClick={toggleOnlyStockedAtLocation}
                    aria-pressed={onlyStockedAtLocation}
                    className={`px-2 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap border transition-colors ${
                      onlyStockedAtLocation
                        ? 'bg-[#0D9488] dark:bg-teal-950/60 border-[#0F766E] dark:border-teal-700 text-white dark:text-teal-300'
                        : 'bg-white dark:bg-[#0B1320] border-[#C4D3E6] dark:border-slate-700/80 text-[#1E3352] dark:text-slate-300'
                    }`}
                  >
                    In stock
                  </button>
                )}
              </div>
            </div>

            {activeParentCategory && activeParentSubcategories.length > 0 && (
              <div
                aria-label={`${activeParentCategory.name} subcategories`}
                className="flex items-center gap-1.5 overflow-x-auto pt-1.5 border-t border-[#CFDCEB] dark:border-slate-800"
              >
                <button
                  type="button"
                  onClick={() => setSelectedSubcategory('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    selectedSubcategory === 'all'
                      ? 'bg-[#0F1F38] dark:bg-slate-100 text-white dark:text-[#0F172A]'
                      : 'bg-white dark:bg-slate-800/80 border border-[#CBD5E1] dark:border-transparent text-[#1E3352] dark:text-slate-300 hover:bg-[#E2E8F0] dark:hover:bg-slate-700'
                  }`}
                >
                  All in {activeParentCategory.name} ({parentRolledUpCount.get(activeParentCategory.categoryId) || 0})
                </button>
                {activeParentSubcategories.map((sub) => (
                  <button
                    key={sub.categoryId}
                    type="button"
                    onClick={() => setSelectedSubcategory(sub.categoryId)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      selectedSubcategory === sub.categoryId
                        ? 'bg-[#0F1F38] dark:bg-slate-100 text-white dark:text-[#0F172A]'
                        : 'bg-white dark:bg-slate-800/80 border border-[#CBD5E1] dark:border-transparent text-[#1E3352] dark:text-slate-300 hover:bg-[#E2E8F0] dark:hover:bg-slate-700'
                    }`}
                  >
                    {sub.name} ({categoryCounts.byId.get(sub.categoryId) || 0})
                  </button>
                ))}
              </div>
            )}
          </div>

          {lastScan && (
            <div
              className={`shrink-0 px-3 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                lastScan.status === 'success'
                  ? 'bg-[#EFF6FF] dark:bg-blue-950/40 border-[#BFDBFE] dark:border-blue-800 text-[#0F1F38] dark:text-blue-200'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-[#DC2626] dark:text-red-200'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {lastScan.status === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-[#DC2626] dark:text-red-400 shrink-0" />
                )}
                <span className="font-mono font-semibold shrink-0">[{lastScan.code}]</span>
                <span className="truncate font-medium">{lastScan.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setLastScan(null)}
                className="text-[#64748B] hover:text-[#0F172A] dark:hover:text-white shrink-0"
                aria-label="Dismiss scan message"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Independently Scrollable Full-Height Product Grid */}
          <div className="pos-scroll flex-1 min-h-0 lg:overflow-y-auto lg:pr-1 pb-2">
            <PosCatalogGrid
              menuView={menuView}
              branchProducts={branchProducts}
              inventoryByProduct={inventoryByProduct}
              activeBranchId={activeBranchId}
              priceTier={priceTier}
              allowNegative={allowNegative}
              currencySymbol={sym}
              stockBatches={stockBatches}
              isAllLocationsMode={isAllLocationsMode}
              onlyStockedAtLocation={onlyStockedAtLocation}
              activeSellingLocation={activeSellingLocation}
              getProductAvailability={getProductAvailability}
              getUnitPriceForTier={getUnitPriceForTier}
              getProductLocationOptions={getProductLocationOptions}
              onAddProduct={addProductToCart}
              onShowAllBranchItems={toggleOnlyStockedAtLocation}
              cartQtyByProduct={cartQtyByProduct}
              highlightedProductId={highlightedCatalogProductId}
            />
          </div>
        </div>

        {/* Zone 3: Full-Height Order & Pay Rail */}
        <PosCartPanel
        mobileTab={mobileTab}
        heldOrdersCount={heldOrders.length}
        onOpenHeldOrders={() => setShowHeldOrders(true)}
        activeBranchCode={activeBranch?.branchName}
        activeBranchId={activeBranchId}
        currencySymbol={sym}
        priceTier={priceTier}
        wholesalePlanEnabled={wholesalePlanEnabled}
        canSwitchWholesale={canSwitchWholesale}
        onSelectPriceTier={handleSelectPriceTier}
        cart={cart}
        setCart={setCart}
        totalCartItems={totalCartItems}
        confirmClearCart={confirmClearCart}
        setConfirmClearCart={setConfirmClearCart}
        lastClearedCount={
          clearedCartSnapshot
            ? roundStockQty(
                clearedCartSnapshot.cart.reduce((sum, l) => sum + l.quantity, 0),
                4
              )
            : 0
        }
        onUndoClearCart={() => {
          if (!clearedCartSnapshot) return;
          setCart(clearedCartSnapshot.cart);
          setOrderDiscountInput(clearedCartSnapshot.orderDiscountInput);
          setOrderNote(clearedCartSnapshot.orderNote);
          setTableNumber(clearedCartSnapshot.tableNumber);
          setOrderType(clearedCartSnapshot.orderType);
          setSelectedCustomerId(clearedCartSnapshot.selectedCustomerId);
          setLoyaltyPointsInput(clearedCartSnapshot.loyaltyPointsInput);
          setStoreCreditInput(clearedCartSnapshot.storeCreditInput);
          setClearedCartSnapshot(null);
        }}
        onClearCartConfirmed={() => {
          if (cart.length > 0) {
            setClearedCartSnapshot({
              cart,
              orderDiscountInput,
              orderNote,
              tableNumber,
              orderType,
              selectedCustomerId,
              loyaltyPointsInput,
              storeCreditInput,
              branchId: activeBranchId,
            });
          }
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
        onOpenHoldModal={() => setShowHoldModal(true)}
        activeQuotationNumber={activeQuotationNumber}
        onUnlinkQuotation={() => {
          setActiveQuotationId(null);
          setActiveQuotationNumber(null);
        }}
        customers={customers}
        selectedCustomerId={selectedCustomerId}
        setSelectedCustomerId={setSelectedCustomerId}
        selectedCustomer={selectedCustomer}
        canCreateCustomers={hasPermission('customers.create')}
        onOpenNewCustomer={() => setShowNewCustomer(true)}
        availableLoyaltyPoints={availableLoyaltyPoints}
        availableStoreCreditMinor={availableStoreCreditMinor}
        customerPrevCreditBalanceMinor={customerPrevCreditBalanceMinor}
        customerCreditLimitMinor={customerCreditLimitMinor}
        inventoryByProduct={inventoryByProduct}
        stockBatches={stockBatches}
        defaultTaxCategory={defaultTaxCategory}
        defaultTaxRateBps={defaultTaxRateBps}
        taxIncludedInPrice={taxIncludedInPrice}
        taxLabel={organization?.taxLabel}
        taxDisplayMode={systemSettings?.taxDisplayMode}
        highlightedProductId={highlightedProductId}
        branchLocations={branchLocations}
        activeSellingLocation={activeSellingLocation}
        isAllLocationsMode={isAllLocationsMode}
        canOverrideLocation={canOverrideLocation}
        getProductLocationOptions={getProductLocationOptions}
        isAllowNegativeForLocation={isAllowNegativeForLocation}
        changeCartLineLocation={changeCartLineLocation}
        changeCartLineUnit={changeCartLineUnit}
        updateCartQty={updateCartQty}
        setCartLineQty={setCartLineQty}
        canApplyDiscounts={canApplyDiscounts}
        updateLineDiscount={updateLineDiscount}
        restaurantOrderDetailsActive={restaurantOrderDetailsActive}
        orderType={orderType}
        setOrderType={setOrderType}
        tableNumber={tableNumber}
        setTableNumber={setTableNumber}
        branchDiningTables={branchDiningTables}
        orderNote={orderNote}
        setOrderNote={setOrderNote}
        orderDiscountInput={orderDiscountInput}
        setOrderDiscountInput={setOrderDiscountInput}
        maxDiscountPct={maxDiscountPct}
        configuredMaxDiscountPct={configuredMaxDiscountPct}
        maxOrderDiscountMinor={maxOrderDiscountMinor}
        discountOverrideGranted={discountOverrideGranted}
        canBypassLimitsDirectly={canBypassLimitsDirectly}
        hasSupervisorPin={Boolean(systemSettings?.supervisorOverridePinHash)}
        onDirectDiscountBypass={() => {
          setDiscountOverrideGranted(true);
          setOverrideApprovedBy(`Direct Override (${userProfile?.fullName || 'Supervisor'})`);
          notify('success', 'Discount Cap Unlocked', 'You can apply up to 100% discount on this sale.');
        }}
        onRequestDiscountPin={() =>
          setPinModalContext({
            reason: 'discount',
            title: 'Supervisor Discount Override',
            subtitle: `Current cashier cap is ${configuredMaxDiscountPct}%. Enter Supervisor PIN to allow up to 100% discount on this sale.`,
          })
        }
        applyOrderDiscountPct={applyOrderDiscountPct}
        loyaltyCreditPlanEnabled={loyaltyCreditPlanEnabled}
        loyaltyPointValueMinor={loyaltyPointValueMinor}
        loyaltyEarnRateBps={loyaltyEarnRateBps}
        loyaltyPointsInput={loyaltyPointsInput}
        setLoyaltyPointsInput={setLoyaltyPointsInput}
        storeCreditInput={storeCreditInput}
        setStoreCreditInput={setStoreCreditInput}
        netAfterLoyaltyMinor={netAfterLoyaltyMinor}
        promoCodeInput={promoCodeInput}
        setPromoCodeInput={setPromoCodeInput}
        appliedPromo={appliedPromo}
        promoValidating={promoValidating}
        promoEval={promoEval}
        onApplyPromo={() => void handleApplyPromoCode()}
        onRemovePromo={() => {
          setAppliedPromo(null);
          setPromoCodeInput('');
        }}
        giftCardInput={giftCardInput}
        setGiftCardInput={setGiftCardInput}
        appliedGiftCard={appliedGiftCard}
        giftCardValidating={giftCardValidating}
        onApplyGiftCard={() => void handleApplyGiftCard()}
        onRemoveGiftCard={() => {
          setAppliedGiftCard(null);
          setGiftCardInput('');
        }}
        totals={totals}
        appliedPromoDiscountMinor={appliedPromoDiscountMinor}
        loyaltyDiscountMinor={loyaltyDiscountMinor}
        reqLoyaltyPoints={reqLoyaltyPoints}
        appliedStoreCreditMinor={appliedStoreCreditMinor}
        appliedGiftCardMinor={appliedGiftCardMinor}
        netPayableDueMinor={netPayableDueMinor}
        quickCashSuggestionsMinor={quickCashSuggestionsMinor}
        isOperational={!entitlementsLoading && entitlements ? entitlements.isOperational : true}
        blockingReason={entitlements?.blockingReason}
        onQuickCash={openPaymentWithCash}
        onOpenPayment={openPaymentModal}
      />
      </div>

      <PosPaymentModal
        open={showPayment}
        onClose={() => setShowPayment(false)}
        currencySymbol={sym}
        netPayableDueMinor={netPayableDueMinor}
        orderTotalMinor={totals.totalMinor}
        loyaltyDiscountMinor={loyaltyDiscountMinor}
        appliedStoreCreditMinor={appliedStoreCreditMinor}
        quickCashSuggestionsMinor={quickCashSuggestionsMinor}
        onApplyQuickTender={applyQuickTenderAmount}
        supportedMethods={supportedMethods}
        splitPayments={splitPayments}
        setSplitPayments={setSplitPayments}
        activeSplitIdx={activeSplitIdx}
        setActiveSplitIdx={setActiveSplitIdx}
        remainingDueMinor={remainingDueMinor}
        totalTenderedMinor={totalTenderedMinor}
        selectedCustomer={selectedCustomer}
        loyaltyCreditPlanEnabled={loyaltyCreditPlanEnabled}
        canCreditSaleRole={canCreditSaleRole}
        creditOverrideGranted={creditOverrideGranted}
        allowCreditSale={allowCreditSale}
        setAllowCreditSale={setAllowCreditSale}
        creditShortfallMinor={creditShortfallMinor}
        customerCreditLimitMinor={customerCreditLimitMinor}
        customerPrevCreditBalanceMinor={customerPrevCreditBalanceMinor}
        needsCreditOverride={needsCreditOverride}
        canBypassLimitsDirectly={canBypassLimitsDirectly}
        onRequestPin={(ctx) => setPinModalContext(ctx)}
        onApproveDirectCreditOverride={() => {
          setCreditOverrideGranted(true);
          setOverrideApprovedBy(`Direct Override (${userProfile?.fullName || 'Supervisor'})`);
          notify('success', 'Credit Override Approved', 'Above-limit credit authorized for this order.');
        }}
        processingSale={processingSale}
        onConfirmSale={() => void handleCompleteSale()}
      />

      {showNewCustomer && (
        <Suspense fallback={null}>
          <PosQuickCustomerModal
            open={showNewCustomer}
            onClose={() => setShowNewCustomer(false)}
            name={newCustName}
            onNameChange={setNewCustName}
            phone={newCustPhone}
            onPhoneChange={setNewCustPhone}
            onSubmit={(e) => void handleQuickCreateCustomer(e)}
          />
        </Suspense>
      )}

      {showHoldModal && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {showHeldOrders && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {showRecentReceipts && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {showShiftDrawer && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {showCameraScanner && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {showScannerConfig && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {receiptSale && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {pinModalContext && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {extensionPickerState && (
        <PosExtensionPickerModal
          open={Boolean(extensionPickerState)}
          product={extensionPickerState.product}
          basePriceMinor={extensionPickerState.basePriceMinor}
          baseCostPriceMinor={extensionPickerState.baseCostPriceMinor}
          currencySymbol={sym}
          variants={extensionPickerState.variants}
          modifierGroups={extensionPickerState.modifierGroups}
          serialUnits={extensionPickerState.serialUnits}
          alreadyCartSerialIds={cartSerialIds}
          initialVariantId={extensionPickerState.initialVariantId}
          initialSerialIds={extensionPickerState.initialSerialIds}
          onCancel={() => setExtensionPickerState(null)}
          onConfirm={(selection) => {
            commitExtensionSelection(
              extensionPickerState.product,
              extensionPickerState.explicitUnit,
              extensionPickerState.explicitLocationId,
              selection
            );
            setExtensionPickerState(null);
          }}
        />
      )}
    </div>
  );
}
