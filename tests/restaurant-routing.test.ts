import assert from 'node:assert/strict';
import {
  formatStationTicketLines,
  isRestaurantKdsActive,
  isRestaurantModuleEnabled,
  isRestaurantOrderDetailsActive,
  isRestaurantPrinterRoutingActive,
  planStationTicketsForSale,
} from '../src/lib/restaurantRouting';
import type { InventoryLocation, PrinterStation, Product, SystemSettings } from '../src/types/pos';

// 1. Default retail / supermarket mode (all restaurant features OFF)
const retailSettings = {
  settingId: 'set_1',
  organizationId: 'org_1',
  receiptHeader: 'Retail',
  receiptFooter: 'Thanks',
  supportedPaymentMethods: ['cash'],
  maxCashierDiscountPct: 10,
  expenseApprovalLimitMinor: 50000,
  refundWindowDays: 7,
  lowStockNotificationsEnabled: true,
} as SystemSettings;

assert.equal(isRestaurantModuleEnabled(retailSettings), false);
assert.equal(isRestaurantKdsActive(retailSettings), false);
assert.equal(isRestaurantPrinterRoutingActive(retailSettings), false);
assert.equal(isRestaurantOrderDetailsActive(retailSettings), false);

// 2. Enabled restaurant mode with granular sub-toggles
const restaurantSettings: SystemSettings = {
  ...retailSettings,
  restaurantModuleEnabled: true,
  restaurantKdsEnabled: true,
  restaurantPrinterRoutingEnabled: true,
  restaurantOrderDetailsEnabled: false,
};
assert.equal(isRestaurantModuleEnabled(restaurantSettings), true);
assert.equal(isRestaurantKdsActive(restaurantSettings), true);
assert.equal(isRestaurantPrinterRoutingActive(restaurantSettings), true);
assert.equal(isRestaurantOrderDetailsActive(restaurantSettings), false);

// 3. Multi-location splitting: Restaurant (cashier full receipt) + Bar + Kitchen
const locations: InventoryLocation[] = [
  {
    locationId: 'loc_rest',
    organizationId: 'org_1',
    branchId: 'br_1',
    name: 'Restaurant Front',
    code: 'REST',
    locationType: 'sales_floor',
    stationType: 'cashier',
    isDefault: true,
    isSellableLocation: true,
    status: 'active',
    createdBy: 'u1',
  },
  {
    locationId: 'loc_bar',
    organizationId: 'org_1',
    branchId: 'br_1',
    name: 'Main Bar',
    code: 'BAR',
    locationType: 'sales_floor',
    stationType: 'bar',
    isKdsEnabled: true,
    isDefault: false,
    isSellableLocation: true,
    status: 'active',
    createdBy: 'u1',
  },
  {
    locationId: 'loc_kitchen',
    organizationId: 'org_1',
    branchId: 'br_1',
    name: 'Hot Kitchen',
    code: 'KIT',
    locationType: 'other',
    stationType: 'kitchen',
    isKdsEnabled: true,
    isDefault: false,
    isSellableLocation: true,
    status: 'active',
    createdBy: 'u1',
  },
];

const printers: PrinterStation[] = [
  {
    printerId: 'prt_cashier',
    organizationId: 'org_1',
    branchId: 'br_1',
    name: 'Cashier Printer',
    stationType: 'cashier',
    width: '80mm',
    connectionType: 'usb',
    assignedLocationIds: ['loc_rest'],
    printFullReceipt: true,
    status: 'active',
    createdBy: 'u1',
  },
  {
    printerId: 'prt_bar',
    organizationId: 'org_1',
    branchId: 'br_1',
    name: 'Bar Thermal',
    stationType: 'bar',
    width: '80mm',
    connectionType: 'network_bridge',
    host: '192.168.1.50',
    port: 9100,
    assignedLocationIds: ['loc_bar'],
    printFullReceipt: false,
    status: 'active',
    createdBy: 'u1',
  },
  {
    printerId: 'prt_kit',
    organizationId: 'org_1',
    branchId: 'br_1',
    name: 'Kitchen Thermal',
    stationType: 'kitchen',
    width: '80mm',
    connectionType: 'network_bridge',
    host: '192.168.1.51',
    port: 9100,
    assignedLocationIds: ['loc_kitchen'],
    printFullReceipt: false,
    status: 'active',
    createdBy: 'u1',
  },
];

const productsById = new Map<string, Product>([
  [
    'p_burger',
    {
      productId: 'p_burger',
      organizationId: 'org_1',
      name: 'Cheese Burger',
      sku: 'BRG-1',
      costPriceMinor: 2000,
      sellingPriceMinor: 5000,
      taxCategory: 'standard',
      minimumStock: 0,
      prepLocationId: 'loc_kitchen', // Stocked at Restaurant Front, prepared in Kitchen!
      status: 'active',
    },
  ],
  [
    'p_beer',
    {
      productId: 'p_beer',
      organizationId: 'org_1',
      name: 'Club Beer',
      sku: 'BEER-1',
      costPriceMinor: 1000,
      sellingPriceMinor: 2500,
      taxCategory: 'standard',
      minimumStock: 0,
      status: 'active',
    },
  ],
  [
    'p_bag',
    {
      productId: 'p_bag',
      organizationId: 'org_1',
      name: 'Takeaway Bag',
      sku: 'BAG-1',
      costPriceMinor: 100,
      sellingPriceMinor: 200,
      taxCategory: 'standard',
      minimumStock: 0,
      status: 'active',
    },
  ],
]);

const plans = planStationTicketsForSale({
  branchId: 'br_1',
  transactionNumber: 'TXN-0042',
  saleLocationId: 'loc_rest',
  items: [
    { productId: 'p_burger', productName: 'Cheese Burger', quantity: 2, locationId: 'loc_rest', itemNote: 'No onions' },
    { productId: 'p_beer', productName: 'Club Beer', quantity: 3, locationId: 'loc_bar' },
    { productId: 'p_bag', productName: 'Takeaway Bag', quantity: 1, locationId: 'loc_rest' },
  ],
  productsById,
  locations,
  printers,
  kdsEnabled: true,
  printerRoutingEnabled: true,
});

// Should only create Kitchen & Bar station tickets (not for cashier-only Takeaway Bag!)
assert.equal(plans.length, 2);

const kitchenPlan = plans.find((p) => p.locationId === 'loc_kitchen');
assert.ok(kitchenPlan, 'Kitchen ticket expected via product prepLocationId override');
assert.equal(kitchenPlan.items.length, 1);
assert.equal(kitchenPlan.items[0].productName, 'Cheese Burger');
assert.equal(kitchenPlan.items[0].itemNote, 'No onions');
assert.equal(kitchenPlan.matchedPrinters[0].printerId, 'prt_kit');

const barPlan = plans.find((p) => p.locationId === 'loc_bar');
assert.ok(barPlan, 'Bar ticket expected');
assert.equal(barPlan.items.length, 1);
assert.equal(barPlan.items[0].productName, 'Club Beer');
assert.equal(barPlan.matchedPrinters[0].printerId, 'prt_bar');

// 4. Ticket lines contain NO prices and clearly mark VOID tickets
const voidLines = formatStationTicketLines({
  stationLabel: 'Hot Kitchen',
  ticketNumber: 'V-0042',
  transactionNumber: 'TXN-0042',
  ticketType: 'void',
  orderType: 'dine_in',
  tableNumber: '7',
  items: [{ productId: 'p_burger', productName: 'Cheese Burger', quantity: 1, itemNote: 'Cancelled' }],
  width: '80mm',
});
assert.ok(voidLines.some((l) => l.includes('VOID / CANCEL')));
assert.ok(voidLines.some((l) => l.includes('TABLE 7')));
assert.ok(voidLines.some((l) => l.includes('VOID 1 x Cheese Burger')));
assert.ok(voidLines.every((l) => !l.includes('GH₵') && !l.includes('50.00')));

console.log('ALL RESTAURANT ROUTING TESTS PASSED');
