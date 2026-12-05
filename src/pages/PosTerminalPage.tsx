import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Award,
  Barcode,
  Camera,
  CheckCircle2,
  CreditCard,
  Gift,
  LayoutGrid,
  List,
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
import { ReceiptModal } from '../components/ReceiptModal';
import { ScannerConfigModal } from '../components/ScannerConfigModal';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import {
  DEFAULT_SCANNER_CONFIG,
  findProductByScanCode,
  isProductAvailableAtBranch,
  loadScannerConfig,
  parseScanInput,
  playScannerTone,
  saveScannerConfig,
  type ScannerInputConfig,
} from '../lib/barcode';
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
import { sanitizeHttpUrl } from '../lib/url';
import { isSuperAdminOrAccountOwner } from '../lib/permissions';
import { makeId } from '../services/auditService';
import { createCustomer } from '../services/operationsService';
import { fetchSaleItems, processPosSale, type PosPaymentSplit } from '../services/posService';
import type { BranchInventory, PriceTier, Product, Sale, SaleItem, SinglePaymentMethod } from '../types/pos';

interface CartLine {
  product: Product;
  quantity: number;
  unitPriceMinor: number;
  costPriceMinor: number;
  discountMinor: number;
  availableStock: number;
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
  const { products, categories, branchInventory, customers, cashSessions, sales } = useData();
  const { terminals, entitlements, entitlementsLoading, memberships, hasFeature } = useEntitlements();
  const { notify } = useToast();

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
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [menuView, setMenuView] = useState<'compact' | 'list'>('compact');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderDiscountInput, setOrderDiscountInput] = useState('0');
  const [orderNote, setOrderNote] = useState('');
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
  const cartRef = useRef<CartLine[]>(cart);
  cartRef.current = cart;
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
  const allowNegative = Boolean(organization?.allowNegativeInventory);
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
      tier: PriceTier
    ): number => {
      const retail = inv?.sellingPriceMinor ?? product.sellingPriceMinor;
      const wholesale = product.wholesalePriceMinor ?? 0;
      return tier === 'wholesale' && wholesale > 0 ? wholesale : retail;
    },
    []
  );

  const applyPriceTierToCart = useCallback(
    (nextTier: PriceTier) => {
      setPriceTier(nextTier);
      setCart((prev) =>
        prev.map((line) => {
          const inv = effectiveBranchInventory.find(
            (i) => i.branchId === activeBranchId && i.productId === line.product.productId
          );
          const nextPrice = getUnitPriceForTier(line.product, inv, nextTier);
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
          map.set(line.productId, (map.get(line.productId) || 0) + line.quantity);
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

  useEffect(() => {
    if (!organization?.organizationId || !activeBranchId) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (products.length === 0 && branchInventory.length === 0) return;
    saveOfflineCatalog({
      organizationId: organization.organizationId,
      branchId: activeBranchId,
      cachedAtIso: new Date().toISOString(),
      products,
      categories,
      inventory: branchInventory.filter((i) => i.branchId === activeBranchId),
    });
  }, [organization?.organizationId, activeBranchId, products, categories, branchInventory]);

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

  const inventoryByProduct = useMemo(() => {
    const map = new Map<string, (typeof branchInventory)[number]>();
    for (const inv of effectiveBranchInventory) {
      if (inv.branchId === activeBranchId) {
        const queuedQty = offlineQueuedQtyMap.get(inv.productId) || 0;
        map.set(inv.productId, {
          ...inv,
          quantityAvailable: Math.max(0, inv.quantityAvailable - queuedQty),
        });
      }
    }
    return map;
  }, [effectiveBranchInventory, activeBranchId, offlineQueuedQtyMap]);

  const branchProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return effectiveProducts.filter((p) => {
      if (!isProductAvailableAtBranch(p, activeBranchId)) return false;
      if (selectedCategory !== 'all' && p.categoryId !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
      );
    });
  }, [effectiveProducts, activeBranchId, selectedCategory, search]);

  const scanLookupMap = useMemo(() => {
    const map = new Map<string, Product>();
    // Populate SKUs first so exact barcodes always take precedence if they overlap
    for (const p of effectiveProducts) {
      if (!isProductAvailableAtBranch(p, activeBranchId)) continue;
      const skuKey = p.sku.trim().toLowerCase();
      if (skuKey) map.set(skuKey, p);
    }
    for (const p of effectiveProducts) {
      if (!isProductAvailableAtBranch(p, activeBranchId)) continue;
      if (p.barcode) {
        const bcKey = p.barcode.trim().toLowerCase();
        if (bcKey) map.set(bcKey, p);
      }
    }
    return map;
  }, [effectiveProducts, activeBranchId]);

  const highlightCartProduct = useCallback((productId: string) => {
    setHighlightedProductId(productId);
    window.setTimeout(() => {
      setHighlightedProductId((prev) => (prev === productId ? null : prev));
    }, 1400);
  }, []);

  const addProductToCart = useCallback(
    (product: Product, quantityToAdd = 1): { ok: boolean; reason?: string } => {
      const inv = inventoryByProduct.get(product.productId);
      if (!inv) {
        const reason = `${product.name} has not been stocked at ${activeBranch?.branchName || 'this branch'}.`;
        notify('error', 'No Branch Stock Record', reason);
        return { ok: false, reason };
      }

      const currentCart = cartRef.current;
      const existing = currentCart.find((c) => c.product.productId === product.productId);
      const nextQty = (existing?.quantity || 0) + quantityToAdd;
      if (!allowNegative && nextQty > inv.quantityAvailable) {
        const reason = `Only ${inv.quantityAvailable} unit(s) of ${product.name} available at this branch.`;
        notify('error', 'Insufficient Stock', reason);
        return { ok: false, reason };
      }

      const unitPriceMinor = getUnitPriceForTier(product, inv, priceTier);
      const nextCart = existing
        ? currentCart.map((c) =>
            c.product.productId === product.productId
              ? { ...c, quantity: nextQty, unitPriceMinor, availableStock: inv.quantityAvailable }
              : c
          )
        : [
            ...currentCart,
            {
              product,
              quantity: quantityToAdd,
              unitPriceMinor,
              costPriceMinor: inv.costPriceMinor ?? product.costPriceMinor,
              discountMinor: 0,
              availableStock: inv.quantityAvailable,
            },
          ];

      cartRef.current = nextCart;
      setCart(nextCart);

      highlightCartProduct(product.productId);
      return { ok: true };
    },
    [inventoryByProduct, activeBranch, allowNegative, notify, highlightCartProduct, getUnitPriceForTier, priceTier]
  );

  const processScannedCode = useCallback(
    (rawInput: string): boolean => {
      const { code, quantity } = parseScanInput(rawInput, scannerConfig);
      if (!code) return false;

      const normalized = code.toLowerCase();
      const matched =
        scanLookupMap.get(normalized) ||
        findProductByScanCode(effectiveProducts, activeBranchId, code);

      if (!matched) {
        if (soundEnabled) playScannerTone('error');
        const message = `No active branch product matches "${code}".`;
        setLastScan({
          status: 'error',
          code,
          message,
          timestamp: Date.now(),
        });
        notify('error', 'Barcode Not Found', message);
        return false;
      }

      const result = addProductToCart(matched, quantity);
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
      const inv = inventoryByProduct.get(matched.productId);
      const unitPrice = getUnitPriceForTier(matched, inv, priceTier);
      setLastScan({
        status: 'success',
        code: matched.barcode || matched.sku,
        message: `Added ${matched.name} ×${quantity} (${formatMoney(unitPrice * quantity, sym)})`,
        timestamp: Date.now(),
      });
      return true;
    },
    [
      scannerConfig,
      scanLookupMap,
      effectiveProducts,
      activeBranchId,
      soundEnabled,
      addProductToCart,
      notify,
      inventoryByProduct,
      getUnitPriceForTier,
      priceTier,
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

  // Global Hardware Keyboard-Wedge Scanner Listener + F2/F8/F9/Esc shortcuts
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
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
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

  const updateCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.product.productId !== productId) return c;
          const next = c.quantity + delta;
          if (next <= 0) return null;
          if (!allowNegative && next > c.availableStock) {
            notify('error', 'Stock Limit Reached', `Only ${c.availableStock} available.`);
            return c;
          }
          return { ...c, quantity: next };
        })
        .filter((x): x is CartLine => x !== null)
    );
  };

  const setCartLineQty = (productId: string, rawQtyStr: string) => {
    const parsed = Number.parseInt(rawQtyStr, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    setCart((prev) =>
      prev.map((c) => {
        if (c.product.productId !== productId) return c;
        if (!allowNegative && parsed > c.availableStock) {
          notify('error', 'Stock Limit Reached', `Only ${c.availableStock} available.`);
          return { ...c, quantity: Math.max(1, c.availableStock) };
        }
        return { ...c, quantity: parsed };
      })
    );
  };

  const updateLineDiscount = (productId: string, discountStr: string) => {
    if (!canApplyDiscounts) return;
    const rawMinor = Math.max(0, toMinorUnits(discountStr));
    setCart((prev) =>
      prev.map((c) => {
        if (c.product.productId !== productId) return c;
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

  const totals = useMemo(() => {
    return calculateOrderTotals(
      cart.map((c) => ({
        unitPriceMinor: c.unitPriceMinor,
        costPriceMinor: c.costPriceMinor,
        quantity: c.quantity,
        discountMinor: c.discountMinor,
        taxCategory: resolveProductTaxCategory(c.product, defaultTaxCategory),
      })),
      orderDiscountMinor,
      defaultTaxRateBps,
      taxIncludedInPrice
    );
  }, [cart, orderDiscountMinor, defaultTaxRateBps, defaultTaxCategory, taxIncludedInPrice]);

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

  const netPayableDueMinor = Math.max(0, netAfterLoyaltyMinor - appliedStoreCreditMinor);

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
      if (!prod || !inv || !isProductAvailableAtBranch(prod, activeBranchId)) {
        warnings.push(`${heldItem.productName} is no longer stocked at this branch`);
        continue;
      }

      const existingIdx = nextLines.findIndex((l) => l.product.productId === prod.productId);
      const existingQty = existingIdx >= 0 ? nextLines[existingIdx].quantity : 0;
      let targetQty = existingQty + heldItem.quantity;

      if (!allowNegative && targetQty > inv.quantityAvailable) {
        targetQty = inv.quantityAvailable;
        if (targetQty <= existingQty) {
          warnings.push(`${prod.name} has insufficient stock (${inv.quantityAvailable} left)`);
          continue;
        }
        warnings.push(`${prod.name} adjusted to ${targetQty} available`);
      }

      const unitPriceMinor = getUnitPriceForTier(prod, inv, priceTier);
      const costPriceMinor = inv.costPriceMinor ?? prod.costPriceMinor;
      const maxLineDisc = Math.round((unitPriceMinor * targetQty * maxDiscountPct) / 100);
      const mergedDisc =
        existingIdx >= 0
          ? Math.min(nextLines[existingIdx].discountMinor + heldItem.discountMinor, maxLineDisc)
          : Math.min(heldItem.discountMinor, maxLineDisc);

      const lineObj: CartLine = {
        product: prod,
        quantity: targetQty,
        unitPriceMinor,
        costPriceMinor,
        discountMinor: mergedDisc,
        availableStock: inv.quantityAvailable,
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
      allowCreditSale;

    const queueSaleLocallyAndPrint = (custName?: string, custId?: string) => {
      const queueId = makeId('off');
      const provisionalNumber = `OFF-${Date.now().toString(36).toUpperCase()}`;
      const offlineSaleId = makeId('sale_off');

      enqueueOfflineSale({
        queueId,
        idempotencyKey,
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        cashierId: userProfile.uid,
        cashierName: userProfile.fullName,
        cashSessionId: activeCashSession?.sessionId,
        customerId: custId,
        customerName: custName,
        taxIncludedInPrice,
        lines: cart.map((c) => ({
          productId: c.product.productId,
          productName: c.product.name,
          sku: c.product.sku,
          quantity: c.quantity,
          unitPriceMinor: c.unitPriceMinor,
          costPriceMinor: c.costPriceMinor,
          discountMinor: c.discountMinor,
          taxRateBps:
            resolveProductTaxCategory(c.product, defaultTaxCategory) === 'standard'
              ? defaultTaxRateBps
              : 0,
        })),
        cartDiscountMinor: orderDiscountMinor,
        payments: payments.filter(
          (p): p is { method: SinglePaymentMethod; amountMinor: number; reference?: string } =>
            p.method !== 'store_credit'
        ),
        totalMinor: totals.totalMinor,
        createdAtIso: new Date().toISOString(),
        syncStatus: 'pending',
      });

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
          productId: c.product.productId,
          productName: c.product.name,
          sku: c.product.sku,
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
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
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
        settingId: systemSettings?.settingId,
        cashierName: userProfile.fullName,
        cashSessionId: activeCashSession?.sessionId,
        customerId: cust?.customerId,
        customerName: cust?.fullName,
        priceTier,
        loyaltyPointsUsed: reqLoyaltyPoints > 0 ? reqLoyaltyPoints : undefined,
        storeCreditUsedMinor: appliedStoreCreditMinor > 0 ? appliedStoreCreditMinor : undefined,
        allowCreditSale: allowCreditSale && Boolean(cust),
        overrideApprovedBy: resolvedOverrideApprovedBy || undefined,
        orderDiscountMinor,
        items: cart.map((c) => ({
          productId: c.product.productId,
          productName: c.product.name,
          sku: c.product.sku,
          quantity: c.quantity,
          discountMinor: c.discountMinor,
          taxCategory: resolveProductTaxCategory(c.product, defaultTaxCategory),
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

      const tenderCount = payments.length + (appliedStoreCreditMinor > 0 ? 1 : 0);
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
        cashierId: userProfile.uid,
        cashierName: userProfile.fullName,
        customerId: cust?.customerId,
        customerName: cust?.fullName,
        itemCount: cart.reduce((s, c) => s + c.quantity, 0),
        subtotalMinor: res.subtotalMinor,
        discountMinor: res.discountMinor,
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
        createdAt: new Date(),
      };

      setReceiptSale(syntheticSale);
      setReceiptItems(res.items);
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

  const totalCartItems = cart.reduce((s, c) => s + c.quantity, 0);

  return (
    <div className="space-y-3 lg:space-y-0 lg:grid lg:grid-cols-12 gap-3.5 items-start">
      {/* Mobile / Portrait-Tablet Segmented Switcher (< lg) */}
      <div className="lg:hidden api-glass-card rounded-xl p-1 grid grid-cols-2 gap-1">
        <button
          type="button"
          onClick={() => setMobileTab('catalog')}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            mobileTab === 'catalog'
              ? 'bg-[#2546D0] text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-[#E9EFF8] dark:hover:bg-slate-800'
          }`}
        >
          Catalog ({branchProducts.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('cart')}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap font-mono tabular-nums ${
            mobileTab === 'cart'
              ? 'bg-[#2546D0] text-white shadow-sm'
              : 'text-[#0F172A] dark:text-white hover:bg-[#E9EFF8] dark:hover:bg-slate-800'
          }`}
        >
          Cart ({totalCartItems}) · {formatMoney(totals.totalMinor, sym)}
        </button>
      </div>

      {/* Left: Catalog & Barcode Scanner */}
      <div
        className={`lg:col-span-7 xl:col-span-8 space-y-3 ${
          mobileTab === 'cart' ? 'hidden lg:block' : 'block'
        }`}
      >
        {!activeCashSession && (
          <div className="api-glass-card !border-amber-400/80 dark:!border-amber-600/70 !bg-amber-50/90 dark:!bg-amber-950/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-amber-950 dark:text-amber-100">
              No active cash register shift is open at{' '}
              <strong>{activeBranch?.branchName}</strong>. Cash payments require an open shift.
            </p>
            <Link
              to="/cash-register"
              className="px-3.5 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 whitespace-nowrap shadow-xs transition-colors"
            >
              Open Shift
            </Link>
          </div>
        )}

        <div className="api-glass-card p-3.5 space-y-3">
          {/* Barcode Scanner Utility Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#DAE4F2] dark:border-slate-800">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F172A] dark:text-white">
                <Barcode className="w-4 h-4 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                POS Scanner
              </span>
              {branchTerminals.length > 0 && (
                <div className="inline-flex items-center gap-1 ml-1">
                  <Monitor className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400" />
                  <select
                    aria-label="Active POS Terminal"
                    value={selectedTerminalId}
                    onChange={(e) => setSelectedTerminalId(e.target.value)}
                    className="px-2.5 py-0.5 text-[11px] font-semibold bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-white"
                  >
                    {branchTerminals.map((t) => (
                      <option key={t.terminalId} value={t.terminalId}>
                        {t.terminalCode} · {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <span className="text-[11px] text-slate-600 dark:text-slate-300 hidden xl:inline">
                <kbd className="px-1.5 py-0.5 bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 rounded-md text-[10px] font-mono font-semibold text-[#0F172A] dark:text-slate-200">F2</kbd> scan ·{' '}
                <kbd className="px-1.5 py-0.5 bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 rounded-md text-[10px] font-mono font-semibold text-[#0F172A] dark:text-slate-200">F8</kbd> hold ·{' '}
                <kbd className="px-1.5 py-0.5 bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 rounded-md text-[10px] font-mono font-semibold text-[#0F172A] dark:text-slate-200">F9</kbd> pay
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowHeldOrders(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                  heldOrders.length > 0
                    ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-200/80 dark:hover:bg-amber-900/60'
                    : 'api-pill-btn text-[#0F172A] dark:text-white'
                }`}
              >
                <PauseCircle className={`w-3.5 h-3.5 text-amber-700 dark:text-amber-400 hubnet-icon-swing ${heldOrders.length > 0 ? 'hubnet-icon-swing-idle' : ''}`} />
                Held ({heldOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setShowRecentReceipts(true)}
                className="api-pill-btn px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] dark:text-white whitespace-nowrap"
              >
                <Receipt className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                Receipts
              </button>
              <button
                type="button"
                onClick={() => setShowShiftDrawer(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                  activeCashSession
                    ? 'bg-[#DCE6FF] dark:bg-blue-950/60 border-[#9DB6FA] dark:border-blue-700 text-[#1C36AD] dark:text-blue-200 hover:bg-[#CBD9FE]'
                    : 'api-pill-btn text-slate-700 dark:text-slate-300'
                }`}
                title="View active cash shift drawer balance"
              >
                <Wallet
                  className={`w-3.5 h-3.5 hubnet-icon-swing ${
                    activeCashSession
                      ? 'text-[#2546D0] dark:text-blue-400'
                      : 'text-amber-600 dark:text-amber-400 hubnet-icon-swing-idle'
                  }`}
                />
                <span className="font-mono tabular-nums">
                  {activeCashSession
                    ? formatMoney(activeCashSession.expectedClosingBalanceMinor, sym)
                    : 'No Shift'}
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updateScannerConfig((prev) => ({ ...prev, wedgeEnabled: !prev.wedgeEnabled }))
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                  wedgeEnabled
                    ? 'bg-[#DCE6FF] dark:bg-blue-950/60 border-[#9DB6FA] dark:border-blue-700 text-[#1C36AD] dark:text-blue-200'
                    : 'api-pill-btn text-slate-600 dark:text-slate-400'
                }`}
                title="Capture rapid input bursts from USB/Bluetooth hardware barcode scanners anywhere on this page"
              >
                <Zap className={`w-3 h-3 hubnet-icon-swing ${wedgeEnabled ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`} />
                Auto-Scan {wedgeEnabled ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => setShowScannerConfig(true)}
                className="api-pill-btn px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] dark:text-white whitespace-nowrap"
                title="Configure scanner prefix/suffix stripping, inter-key delay, and auto-flush speed"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                <span>Scanner</span>
                <span className="font-mono tabular-nums text-[10px] text-slate-600 dark:text-slate-300">
                  {scannerConfig.interKeyDelayMs}ms
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updateScannerConfig((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }))
                }
                className={`p-1.5 rounded-xl border transition-colors ${
                  soundEnabled
                    ? 'api-pill-btn text-[#2546D0] dark:text-blue-400'
                    : 'bg-rose-50 dark:bg-[#0A1120] border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-400'
                }`}
                title={soundEnabled ? 'Mute scanner beep' : 'Enable scanner beep'}
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5 hubnet-icon-swing" /> : <VolumeX className="w-3.5 h-3.5 hubnet-icon-swing" />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2">
            <form onSubmit={handleBarcodeSubmit} className="lg:col-span-7 flex items-center gap-1.5">
              <div className="relative flex-1">
                <Barcode className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={barcodeInputRef}
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  placeholder="Scan barcode, SKU, or 3*barcode..."
                  autoComplete="off"
                  className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#F8FAFE] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 rounded-xl font-mono text-[#0F172A] dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2546D0] focus:bg-white dark:focus:bg-[#0F172A]"
                />
              </div>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-xs font-semibold whitespace-nowrap shrink-0 shadow-xs transition-colors"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setShowCameraScanner(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0E8692] hover:bg-[#0A6B75] text-white text-xs font-semibold whitespace-nowrap shrink-0 shadow-xs transition-colors"
                title="Scan EAN, UPC, or SKU barcodes with device camera"
              >
                <Camera className="w-3.5 h-3.5 hubnet-icon-swing" />
                <span>Camera</span>
              </button>
            </form>
            <div className="lg:col-span-5 relative">
              <Search className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products by name, SKU, barcode..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#F8FAFE] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 rounded-xl text-[#0F172A] dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2546D0] focus:bg-white dark:focus:bg-[#0F172A]"
              />
            </div>
          </div>

          {lastScan && (
            <div
              className={`px-3.5 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                lastScan.status === 'success'
                  ? 'bg-[#DCE6FF] dark:bg-blue-950/50 border-[#9DB6FA] dark:border-blue-700 text-[#1C36AD] dark:text-blue-200'
                  : 'bg-rose-100/90 dark:bg-rose-950/50 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {lastScan.status === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400 shrink-0 hubnet-icon-swing-idle" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-700 dark:text-rose-400 shrink-0 hubnet-icon-swing-idle" />
                )}
                <span className="font-mono font-semibold shrink-0">[{lastScan.code}]</span>
                <span className="truncate font-medium">{lastScan.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setLastScan(null)}
                className="text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white shrink-0"
                aria-label="Dismiss scan message"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`px-3 py-1 rounded-xl text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  selectedCategory === 'all'
                    ? 'bg-[#2546D0] text-white shadow-xs'
                    : 'bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-slate-200 hover:bg-[#DCE6FF] dark:hover:bg-slate-800'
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
                    className={`px-3 py-1 rounded-xl text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      selectedCategory === c.categoryId
                        ? 'bg-[#2546D0] text-white shadow-xs'
                        : 'bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-slate-200 hover:bg-[#DCE6FF] dark:hover:bg-slate-800'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
            </div>
            <div className="flex items-center bg-[#E6EDF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 p-0.5 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setMenuView('compact')}
                title="Compact grid view"
                aria-label="Compact product grid"
                className={`p-1.5 rounded-lg transition-colors ${
                  menuView === 'compact'
                    ? 'bg-white dark:bg-[#1A2847] text-[#2546D0] dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 hubnet-icon-swing" />
              </button>
              <button
                type="button"
                onClick={() => setMenuView('list')}
                title="Dense list view"
                aria-label="Dense product list"
                className={`p-1.5 rounded-lg transition-colors ${
                  menuView === 'list'
                    ? 'bg-white dark:bg-[#1A2847] text-[#2546D0] dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5 hubnet-icon-swing" />
              </button>
            </div>
          </div>
        </div>

        {menuView === 'compact' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
            {branchProducts.map((p) => {
              const inv = inventoryByProduct.get(p.productId);
              const qty = inv?.quantityAvailable ?? 0;
              const price = getUnitPriceForTier(p, inv, priceTier);
              const isWholesale = priceTier === 'wholesale' && Boolean(p.wholesalePriceMinor && p.wholesalePriceMinor > 0);
              const outOfStock = !inv || (!allowNegative && qty <= 0);
              const isLow = inv && qty <= (inv.reorderLevel ?? p.minimumStock);
              const safeImg = sanitizeHttpUrl(p.imageUrl);
              return (
                <button
                  key={p.productId}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProductToCart(p)}
                  className="group text-left api-glass-card corp-card-hover !rounded-xl p-3 hover:!border-[#2546D0]/65 dark:hover:!border-blue-400/65 flex flex-col justify-between gap-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="w-full h-24 rounded-lg bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700/90 overflow-hidden flex items-center justify-center shrink-0">
                    {safeImg ? (
                      <img
                        src={safeImg}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                    ) : (
                      <Package className="w-7 h-7 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#0F172A] dark:text-white line-clamp-2 leading-snug">
                      {p.name}
                    </p>
                    <p className="text-[10px] font-mono font-medium text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                      {p.sku}
                    </p>
                  </div>
                  <div className="pt-1.5 border-t border-[#DAE4F2] dark:border-slate-800 flex items-center justify-between gap-1.5">
                    <span className="text-xs font-extrabold font-mono tabular-nums text-[#2546D0] dark:text-blue-400">
                      {formatMoney(price, sym)}
                      {isWholesale && <span className="ml-1 text-[9px] text-[#0E8692] dark:text-cyan-300 font-sans font-bold">W</span>}
                    </span>
                    <span
                      className={`text-[10px] font-mono tabular-nums truncate ${
                        isLow || outOfStock
                          ? 'text-rose-700 dark:text-rose-400 font-bold'
                          : 'text-slate-600 dark:text-slate-300 font-medium'
                      }`}
                    >
                      {inv ? `${qty} ${p.unit || 'pcs'}` : 'No stock'}
                    </span>
                  </div>
                </button>
              );
            })}
            {branchProducts.length === 0 && (
              <div className="col-span-full api-glass-card p-8 text-center text-xs font-medium text-slate-600 dark:text-slate-300">
                No active products match your search or branch availability.
              </div>
            )}
          </div>
        ) : (
          <div className="api-glass-card overflow-hidden divide-y divide-[#DAE4F2] dark:divide-slate-800">
            {branchProducts.map((p) => {
              const inv = inventoryByProduct.get(p.productId);
              const qty = inv?.quantityAvailable ?? 0;
              const price = getUnitPriceForTier(p, inv, priceTier);
              const isWholesale = priceTier === 'wholesale' && Boolean(p.wholesalePriceMinor && p.wholesalePriceMinor > 0);
              const outOfStock = !inv || (!allowNegative && qty <= 0);
              const isLow = inv && qty <= (inv.reorderLevel ?? p.minimumStock);
              return (
                <button
                  key={p.productId}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProductToCart(p)}
                  className="w-full px-4 py-2.5 text-left hover:bg-[#E9EFF8] dark:hover:bg-slate-800/70 transition-colors flex items-center justify-between gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="min-w-0 flex-1 flex items-center gap-2.5">
                    <span className="text-xs font-bold text-[#0F172A] dark:text-white truncate">
                      {p.name}
                    </span>
                    <span className="text-[11px] font-mono font-medium text-slate-600 dark:text-slate-300 shrink-0">
                      {p.sku}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        isLow || outOfStock
                          ? 'text-rose-700 dark:text-rose-400 font-bold'
                          : 'text-slate-600 dark:text-slate-300 font-medium'
                      }`}
                    >
                      {inv ? `${qty} ${p.unit || 'pcs'}` : 'Unstocked'}
                    </span>
                    <span className="text-xs font-extrabold font-mono tabular-nums text-[#2546D0] dark:text-blue-400 w-24 text-right">
                      {formatMoney(price, sym)}
                      {isWholesale && <span className="ml-1 text-[9px] text-[#0E8692] dark:text-cyan-300 font-sans font-bold">W</span>}
                    </span>
                  </div>
                </button>
              );
            })}
            {branchProducts.length === 0 && (
              <div className="p-8 text-center text-xs font-medium text-slate-600 dark:text-slate-300">
                No active products match your search or branch availability.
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
        <div className="api-glass-header-strip px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="api-medallion w-8 h-8 text-[#2546D0] dark:text-blue-400">
              <ShoppingCart className={`w-4 h-4 ${cart.length > 0 ? 'hubnet-icon-swing-idle' : 'hubnet-icon-swing'}`} />
            </span>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white font-display">
              Current Cart
              {cart.length > 0 && (
                <span className="ml-1.5 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  ({totalCartItems})
                </span>
              )}
            </h2>
          </div>
          {cart.length > 0 && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowHoldModal(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 hover:text-amber-800 whitespace-nowrap"
                title="Park this order to resume later (F8)"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                Hold
              </button>
              <button
                type="button"
                onClick={() => {
                  setCart([]);
                  setOrderDiscountInput('0');
                  setOrderNote('');
                  setLoyaltyPointsInput('0');
                  setStoreCreditInput('0');
                  setAllowCreditSale(false);
                  setDiscountOverrideGranted(false);
                  setWholesaleOverrideGranted(false);
                  setCreditOverrideGranted(false);
                  setOverrideApprovedBy('');
                }}
                className="text-xs text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {/* Customer Selection & Price Tier */}
        <div className="px-3.5 py-2.5 border-b border-[#DAE4F2] dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Price Tier
              {!wholesalePlanEnabled && (
                <span className="ml-1 text-[10px] text-slate-500 dark:text-slate-400">(Business+)</span>
              )}
            </span>
            <div className="inline-flex rounded-lg border border-[#CBD8EA] dark:border-slate-700 bg-[#E6EDF8] dark:bg-slate-800 p-0.5">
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
                    className={`px-2.5 py-0.5 text-[11px] font-semibold rounded-md capitalize transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                      priceTier === tier
                        ? 'bg-white dark:bg-slate-700 text-[#1C36AD] dark:text-blue-200 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white'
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
              className="flex-1 px-2.5 py-1.5 text-xs font-medium bg-[#F8FAFE] dark:bg-slate-800 border border-[#CBD8EA] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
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
                className="p-2 rounded-lg border border-[#CBD8EA] dark:border-slate-700 bg-[#E9EFF8] dark:bg-slate-800 text-[#2546D0] dark:text-blue-400 hover:bg-[#DCE6FF] dark:hover:bg-slate-700 transition-colors"
                title="Register New Customer"
              >
                <UserPlus className="w-3.5 h-3.5 hubnet-icon-swing" />
              </button>
            )}
          </div>
          {selectedCustomer && (
            <div className="text-[11px] px-2.5 py-1.5 rounded-lg bg-[#E9EFF8] dark:bg-slate-800/80 border border-[#CBD8EA] dark:border-slate-700 text-slate-700 dark:text-slate-200 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span>
                  {selectedCustomer.phone || 'No phone'} ·{' '}
                  <span className="font-mono tabular-nums">{selectedCustomer.transactionCount}</span> visits
                </span>
                <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                  Lifetime: {formatMoney(selectedCustomer.totalPurchasesMinor, sym)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#CBD8EA]/80 dark:border-slate-700/70 font-mono tabular-nums">
                <span className="text-amber-800 dark:text-amber-300 font-semibold">
                  Pts: {availableLoyaltyPoints}
                </span>
                <span className="text-[#1C36AD] dark:text-blue-300 font-semibold">
                  Store Credit: {formatMoney(availableStoreCreditMinor, sym)}
                </span>
                {(customerPrevCreditBalanceMinor > 0 || customerCreditLimitMinor > 0) && (
                  <span className="text-rose-700 dark:text-rose-400 font-semibold">
                    Owing: {formatMoney(customerPrevCreditBalanceMinor, sym)} / {formatMoney(customerCreditLimitMinor, sym)}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Cart Items */}
        <div className="p-3.5 space-y-2.5 max-h-[360px] overflow-y-auto divide-y divide-[#DAE4F2] dark:divide-slate-800">
          {cart.map((line) => {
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
            const isHighlighted = highlightedProductId === line.product.productId;
            return (
              <div
                key={line.product.productId}
                className={`pt-2.5 first:pt-0 space-y-2 transition-colors rounded-lg ${
                  isHighlighted ? 'bg-emerald-100/90 dark:bg-emerald-950/60 px-2 py-2 -mx-2' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0F172A] dark:text-slate-100 truncate">
                      {line.product.name}
                    </p>
                    <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      {formatMoney(line.unitPriceMinor, sym)} each
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCart((prev) =>
                        prev.filter((x) => x.product.productId !== line.product.productId)
                      )
                    }
                    className="text-slate-500 hover:text-rose-700 dark:text-slate-400 dark:hover:text-rose-400 p-1"
                    aria-label={`Remove ${line.product.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5 hubnet-icon-swing" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center border border-[#CBD8EA] dark:border-slate-700 rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => updateCartQty(line.product.productId, -1)}
                      className="p-1.5 text-slate-700 dark:text-slate-200 hover:bg-[#E9EFF8] dark:hover:bg-slate-800"
                      aria-label={`Decrease quantity for ${line.product.name}`}
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <input
                      type="number"
                      min="1"
                      aria-label={`Quantity for ${line.product.name}`}
                      value={line.quantity}
                      onChange={(e) => setCartLineQty(line.product.productId, e.target.value)}
                      className="w-11 text-center text-xs font-mono tabular-nums font-semibold py-1 bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 border-x border-[#CBD8EA] dark:border-slate-700 focus:outline-none focus:bg-[#DCE6FF]/40 dark:focus:bg-blue-950/50"
                    />
                    <button
                      type="button"
                      onClick={() => updateCartQty(line.product.productId, 1)}
                      className="p-1.5 text-slate-700 dark:text-slate-200 hover:bg-[#E9EFF8] dark:hover:bg-slate-800"
                      aria-label={`Increase quantity for ${line.product.name}`}
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  {canApplyDiscounts && (
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Disc:</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={fromMinorUnits(line.discountMinor) || ''}
                        onChange={(e) =>
                          updateLineDiscount(line.product.productId, e.target.value)
                        }
                        placeholder="0.00"
                        className="w-16 px-1.5 py-1 text-right text-xs font-mono bg-white dark:bg-slate-800 border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded"
                      />
                    </div>
                  )}

                  <span className="text-xs font-bold font-mono tabular-nums text-[#0F172A] dark:text-slate-100">
                    {formatMoney(lineCalc.lineTotalMinor, sym)}
                  </span>
                </div>
              </div>
            );
          })}

          {cart.length === 0 && (
            <div className="py-10 text-center text-xs font-medium text-slate-600 dark:text-slate-300">
              Scan a barcode or tap products to add them to the cart.
            </div>
          )}
        </div>

        {/* Totals & Checkout */}
        <div className="p-3.5 border-t border-[#CBD8EA] dark:border-slate-800 bg-[#EEF3FA] dark:bg-slate-950/50 rounded-b-lg space-y-2.5">
          {cart.length > 0 && (
            <input
              type="text"
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              placeholder="Optional order note (e.g. packaging / hold ref)..."
              maxLength={120}
              className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-[#CBD8EA] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2546D0]"
            />
          )}

          {canApplyDiscounts && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="text-slate-700 dark:text-slate-200 font-medium flex items-center gap-1">
                  <Percent className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                  Order Discount ({sym})
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={orderDiscountInput}
                  onChange={(e) => setOrderDiscountInput(e.target.value)}
                  className="w-24 px-2 py-1 text-right font-mono bg-white dark:bg-slate-800 border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded"
                />
              </div>
              {cart.length > 0 && (
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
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
                        className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#2546D0] dark:text-blue-400 hover:underline"
                      >
                        <ShieldCheck className="w-3 h-3 hubnet-icon-swing" />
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
                        <ShieldCheck className="w-3 h-3 hubnet-icon-swing" />
                        Override
                      </button>
                    )}
                    {discountOverrideGranted && (
                      <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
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
                          className="px-2 py-0.5 text-[10px] font-mono font-medium rounded-lg border border-[#CBD8EA] dark:border-slate-700 bg-white dark:bg-[#0A1120] hover:bg-[#E9EFF8] dark:hover:bg-slate-800 text-[#0F172A] dark:text-slate-200 transition-colors"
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
            <div className="space-y-1.5 pt-1.5 border-t border-[#DAE4F2] dark:border-slate-800">
              {loyaltyCreditPlanEnabled && availableLoyaltyPoints > 0 && loyaltyPointValueMinor > 0 && (
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-slate-700 dark:text-slate-300 flex items-center gap-1 font-medium">
                    <Award className="w-3 h-3 text-amber-600 dark:text-amber-400 hubnet-icon-swing" />
                    Redeem Pts ({availableLoyaltyPoints} avail)
                  </span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={availableLoyaltyPoints}
                      value={loyaltyPointsInput}
                      onChange={(e) => setLoyaltyPointsInput(e.target.value)}
                      className="w-20 px-2 py-1 text-right font-mono bg-white dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2546D0]"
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
                      className="px-2 py-1 text-[10px] font-semibold rounded-lg border border-[#CBD8EA] dark:border-slate-700 bg-white dark:bg-[#0A1120] text-[#2546D0] dark:text-blue-400 hover:border-[#2546D0]"
                    >
                      Max
                    </button>
                  </div>
                </div>
              )}
              {availableStoreCreditMinor > 0 && (
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-slate-700 dark:text-slate-300 flex items-center gap-1 font-medium">
                    <Gift className="w-3 h-3 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                    Store Credit ({formatMoney(availableStoreCreditMinor, sym)})
                  </span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={storeCreditInput}
                      onChange={(e) => setStoreCreditInput(e.target.value)}
                      className="w-20 px-2 py-1 text-right font-mono bg-white dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2546D0]"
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
                      className="px-2 py-1 text-[10px] font-semibold rounded-lg border border-[#CBD8EA] dark:border-slate-700 bg-white dark:bg-[#0A1120] text-[#2546D0] dark:text-blue-400 hover:border-[#2546D0]"
                    >
                      Max
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-between text-xs text-slate-700 dark:text-slate-300 font-medium">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums">{formatMoney(totals.subtotalMinor, sym)}</span>
          </div>
          <div className="flex justify-between text-xs text-slate-700 dark:text-slate-300 font-medium">
            <span>Discounts</span>
            <span className="font-mono tabular-nums">-{formatMoney(totals.discountMinor, sym)}</span>
          </div>
          {loyaltyDiscountMinor > 0 && (
            <div className="flex justify-between text-xs text-amber-800 dark:text-amber-300 font-medium">
              <span>Loyalty Discount ({reqLoyaltyPoints} pts)</span>
              <span className="font-mono tabular-nums">-{formatMoney(loyaltyDiscountMinor, sym)}</span>
            </div>
          )}
          {appliedStoreCreditMinor > 0 && (
            <div className="flex justify-between text-xs text-[#1C36AD] dark:text-blue-300 font-medium">
              <span>Store Credit Applied</span>
              <span className="font-mono tabular-nums">-{formatMoney(appliedStoreCreditMinor, sym)}</span>
            </div>
          )}
          <div className="flex justify-between text-xs text-slate-700 dark:text-slate-300 font-medium">
            <span>
              Tax ({organization?.taxLabel || 'VAT'}
              {taxIncludedInPrice ? ' · Incl. in price' : ''})
            </span>
            <span className="font-mono tabular-nums">
              {formatTaxDisplayValue({
                taxMinor: totals.taxMinor,
                currencySymbol: sym,
                defaultTaxRateBps,
                taxDisplayMode: systemSettings?.taxDisplayMode,
              })}
            </span>
          </div>
          <div className="flex justify-between text-base font-bold text-[#0F172A] dark:text-slate-100 pt-2 border-t border-[#CBD8EA] dark:border-slate-800">
            <span>{appliedStoreCreditMinor > 0 || loyaltyDiscountMinor > 0 ? 'Payable Total' : 'Grand Total'}</span>
            <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatMoney(netPayableDueMinor, sym)}
            </span>
          </div>

          {loyaltyCreditPlanEnabled &&
            selectedCustomer &&
            loyaltyEarnRateBps > 0 &&
            loyaltyPointValueMinor > 0 &&
            netPayableDueMinor > 0 && (
            <p className="text-[11px] text-amber-800 dark:text-amber-300 font-mono tabular-nums font-semibold">
              Est. Loyalty Earned: +{Math.floor((netPayableDueMinor * loyaltyEarnRateBps) / (10000 * loyaltyPointValueMinor))} pts
            </p>
          )}

          {cart.length > 0 && quickCashSuggestionsMinor.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300 mr-0.5">
                Quick Cash:
              </span>
              {quickCashSuggestionsMinor.slice(0, 3).map((amtMinor, idx) => (
                <button
                  key={amtMinor}
                  type="button"
                  disabled={!entitlementsLoading && entitlements ? !entitlements.isOperational : false}
                  onClick={() => openPaymentWithCash(amtMinor)}
                  className="px-2 py-1 rounded border border-[#CBD8EA] dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-[#2546D0] dark:hover:border-blue-400 text-[11px] font-mono tabular-nums font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap disabled:opacity-50"
                >
                  {idx === 0 ? 'Exact' : formatMoney(amtMinor, sym)}
                </button>
              ))}
            </div>
          )}

          {!entitlementsLoading && entitlements && !entitlements.isOperational && (
            <p className="text-xs text-rose-800 dark:text-rose-200 bg-rose-100/80 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 rounded-lg p-2.5">
              {entitlements.blockingReason || 'Subscription is inactive. Renew in Plan & Billing to process sales.'}
            </p>
          )}

          <div className="flex items-center gap-2 pt-1">
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHoldModal(true)}
                className="api-pill-btn py-2.5 px-3.5 text-amber-900 dark:text-amber-200 text-xs font-semibold whitespace-nowrap"
                title="Park current order (F8)"
              >
                <PauseCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 hubnet-icon-swing" />
                Hold
              </button>
            )}
            <button
              type="button"
              disabled={cart.length === 0 || (!entitlementsLoading && entitlements ? !entitlements.isOperational : false)}
              onClick={openPaymentModal}
              className="flex-1 py-2.5 px-5 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap shadow-[0_10px_24px_rgba(37,70,208,0.28)]"
            >
              <CreditCard className="w-4 h-4 hubnet-icon-swing" />
              Proceed to Payment
            </button>
          </div>
        </div>
      </div>

      {/* Payment Modal */}
      {showPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1B]/72 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#DAE4F2] dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white font-display">
                Payment Confirmation
              </h3>
              <button
                type="button"
                onClick={() => setShowPayment(false)}
                className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#E9EFF8] dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F8FAFE] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Payable Amount Due
                </span>
                <span className="text-xl font-bold font-mono tabular-nums text-[#0F172A] dark:text-white">
                  {formatMoney(netPayableDueMinor, sym)}
                </span>
              </div>
              {(loyaltyDiscountMinor > 0 || appliedStoreCreditMinor > 0) && (
                <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Order Total {formatMoney(totals.totalMinor, sym)}
                  {loyaltyDiscountMinor > 0 ? ` · Loyalty -${formatMoney(loyaltyDiscountMinor, sym)}` : ''}
                  {appliedStoreCreditMinor > 0 ? ` · Store Credit -${formatMoney(appliedStoreCreditMinor, sym)}` : ''}
                </p>
              )}
            </div>

            {quickCashSuggestionsMinor.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Quick Cash Tender (fills active payment row)
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {quickCashSuggestionsMinor.map((amtMinor, idx) => (
                    <button
                      key={amtMinor}
                      type="button"
                      onClick={() => applyQuickTenderAmount(amtMinor)}
                      className="px-2.5 py-1.5 rounded-xl border border-[#CBD8EA] dark:border-slate-700 bg-[#F8FAFE] dark:bg-[#0A1120] hover:bg-[#DCE6FF]/60 dark:hover:bg-blue-950/60 hover:border-[#2546D0] text-xs font-mono tabular-nums font-semibold text-[#0F172A] dark:text-slate-100 whitespace-nowrap transition-colors"
                    >
                      {idx === 0 ? `Exact (${formatMoney(amtMinor, sym)})` : formatMoney(amtMinor, sym)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              {splitPayments.map((sp, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    value={sp.method}
                    onChange={(e) => {
                      const val = e.target.value as SinglePaymentMethod;
                      setActiveSplitIdx(idx);
                      setSplitPayments((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, method: val } : row))
                      );
                    }}
                    className="col-span-4 px-2.5 py-2 text-xs border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                  >
                    {supportedMethods.map((m) => (
                      <option key={m} value={m}>
                        {m.replace('_', ' ').toUpperCase()}
                      </option>
                    ))}
                  </select>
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
                    className="col-span-4 px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2546D0]"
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
                    className="col-span-3 px-2.5 py-2 text-xs bg-white dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2546D0]"
                  />
                  {splitPayments.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSplitPayments((prev) => prev.filter((_, i) => i !== idx));
                        setActiveSplitIdx(0);
                      }}
                      className="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = splitPayments.length;
                    setSplitPayments((prev) => [
                      ...prev,
                      {
                        method: supportedMethods.find((m) => m !== 'cash') || 'mobile_money',
                        amountStr:
                          remainingDueMinor > 0
                            ? fromMinorUnits(remainingDueMinor).toFixed(2)
                            : '0',
                        reference: '',
                      },
                    ]);
                    setActiveSplitIdx(nextIdx);
                  }}
                  className="text-xs font-semibold text-[#2546D0] dark:text-blue-400 hover:underline"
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
            </div>

            {splitPayments.some((p) => p.method !== 'cash') && (
              <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl p-2.5">
                Notice: External Mobile Money / Card / Bank Transfer payment gateway APIs are not
                yet integrated. Confirm receipt manually on your terminal before completing.
              </p>
            )}

            {selectedCustomer && loyaltyCreditPlanEnabled && (
              <div className="p-3 rounded-xl border border-[#CBD8EA] dark:border-slate-700 bg-[#F8FAFE] dark:bg-[#0A1120] space-y-2">
                <label className="flex items-center justify-between gap-2 text-xs font-medium text-[#0F172A] dark:text-slate-200 cursor-pointer">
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
                    className="rounded border-[#CBD8EA] dark:border-slate-600 accent-[#2546D0]"
                  />
                </label>
                {allowCreditSale && (
                  <div className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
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
                  <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200">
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
                      className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 whitespace-nowrap"
                    >
                      Enter PIN
                    </button>
                  </div>
                )}
                {needsCreditOverride && (canCreditSaleRole || creditOverrideGranted) && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200">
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
                        className="px-2.5 py-1 rounded-lg bg-[#2546D0] text-white font-semibold hover:bg-[#1C36AD] whitespace-nowrap"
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
                        className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 whitespace-nowrap"
                      >
                        Enter PIN
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5 text-xs pt-2 border-t border-[#DAE4F2] dark:border-slate-800">
              {remainingDueMinor > 0 && (
                <div className="flex items-center justify-between text-rose-700 dark:text-rose-400 font-medium">
                  <span>{allowCreditSale ? 'Credit Balance to Record:' : 'Remaining Balance Due:'}</span>
                  <span className="font-mono font-bold tabular-nums">
                    {formatMoney(remainingDueMinor, sym)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Change Due to Customer:</span>
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {formatMoney(Math.max(0, totalTenderedMinor - netPayableDueMinor), sym)}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowPayment(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-white"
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
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-xs font-semibold disabled:opacity-50 shadow-[0_10px_24px_rgba(37,70,208,0.28)] transition-colors"
              >
                <CheckCircle2 className="w-4 h-4 hubnet-icon-swing" />
                {processingSale ? 'Completing Sale...' : 'Confirm & Print Receipt'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Customer Modal */}
      {showNewCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1B]/72 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleQuickCreateCustomer(e)}
            className="api-glass-card rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-4"
          >
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white font-display">
              Quick Register Customer
            </h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-white rounded-xl focus:outline-none focus:border-[#2546D0]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Phone
              </label>
              <input
                type="text"
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700 text-[#0F172A] dark:text-white rounded-xl focus:outline-none focus:border-[#2546D0]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewCustomer(false)}
                className="api-pill-btn px-4 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold bg-[#2546D0] hover:bg-[#1C36AD] text-white rounded-xl shadow-xs transition-colors"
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
