export type SnapshotScreenId =
  | 'pos_sale'
  | 'products_uom'
  | 'adding_stock'
  | 'inventory_ops'
  | 'stock_transfers'
  | 'manufacturing_bom'
  | 'returns_refunds'
  | 'reports_audit';

export interface DocStep {
  stepNumber: number;
  title: string;
  instruction: string;
}

export interface SnapshotRegion {
  id: string;
  calloutNumber?: number;
  /** Percentage coordinates (0-100) inside the 16:10 UI snapshot canvas */
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  subtitle?: string;
  tone: 'neutral' | 'surface' | 'primary' | 'success' | 'warning' | 'dark' | 'accent';
  badgeText?: string;
  rows?: string[];
}

export interface SnapshotCalloutPin {
  stepNumber: number;
  /** Percentage coordinate (0-100) on the 16:9 app snapshot image */
  x: number;
  y: number;
}

export interface DocChapter {
  id: SnapshotScreenId;
  chapterNumber: string;
  title: string;
  shortLabel: string;
  modulePath: string;
  requiredPermissions: string;
  summary: string;
  ledgerImpact: string;
  steps: DocStep[];
  proTips: string[];
  snapshotImageUrl: string;
  snapshotAlt: string;
  snapshotCallouts: SnapshotCalloutPin[];
  snapshotHeaderTitle: string;
  snapshotHeaderAction: string;
  snapshotRegions: SnapshotRegion[];
}

export const QUICK_SHORTCUTS = [
  { key: 'F2', action: 'Focus POS Barcode Scanner Input' },
  { key: 'F8', action: 'Hold / Park Active POS Cart' },
  { key: 'F9', action: 'Open Payment & Checkout Modal' },
  { key: '3*SKU', action: 'Quantity Multiplier Barcode Scan (adds 3 units)' },
];

export const ITEM_CLASSIFICATION_CHEATSHEET = [
  { type: 'Sellable Product', pos: 'Yes', inventory: 'Tracked', bom: 'Optional', example: 'Bottled drinks, phones, groceries' },
  { type: 'Raw Material', pos: 'No', inventory: 'Tracked', bom: 'Component', example: 'Sugar, flour, cooking oil, chicken' },
  { type: 'Consumable', pos: 'No', inventory: 'Tracked', bom: 'Internal', example: 'Cleaning detergent, printer ink, gloves' },
  { type: 'Packaging Material', pos: 'No', inventory: 'Tracked', bom: 'Component', example: 'Shopping bags, cartons, wrappers' },
  { type: 'Component', pos: 'No', inventory: 'Tracked', bom: 'Component', example: 'RAM sticks, motherboards, screws' },
  { type: 'Service', pos: 'Yes', inventory: 'Untracked', bom: 'No', example: 'Delivery fee, installation, repair' },
];

export const DOC_CHAPTERS: DocChapter[] = [
  {
    id: 'pos_sale',
    chapterNumber: '01',
    title: 'Opening a Shift & Making a Sale',
    shortLabel: 'POS Sales',
    modulePath: 'Core -> Cash Register & POS Terminal',
    requiredPermissions: 'cashSessions.manage, sales.create',
    summary:
      'Open a branch cash shift, scan or search items, choose selling units (e.g. Bottle, Pack, Carton), settle single or split payments, and issue receipts.',
    ledgerImpact:
      'Deducts base stock (Qty x Conversion Factor), explodes BOM/bundle components on sale, records sale movements, and updates the active cash shift.',
    steps: [
      {
        stepNumber: 1,
        title: 'Open Cash Shift',
        instruction:
          'Go to Core -> Cash Register, click Open Cash Shift, enter starting cash float, and confirm.',
      },
      {
        stepNumber: 2,
        title: 'Find or Scan Items',
        instruction:
          'In POS Terminal, press F2 to scan barcodes (or type 3*SKU for bulk qty) or click items in the catalog grid.',
      },
      {
        stepNumber: 3,
        title: 'Select Selling Unit & Customer',
        instruction:
          'Pick the packaging unit (Bottle, Pack, Carton) on the card or cart line and attach a Customer or Price Tier.',
      },
      {
        stepNumber: 4,
        title: 'Adjust Cart or Hold Order',
        instruction:
          'Edit quantities, apply item/order discounts, or click Hold Order (F8) to park the cart for later.',
      },
      {
        stepNumber: 5,
        title: 'Settle Payment & Issue Receipt',
        instruction:
          'Click Charge / Pay (F9), select Cash, MoMo, Card, Credit, or Split Payment, click Complete Sale, then Print or Download PDF.',
      },
    ],
    proTips: [
      'Scanning a pack-specific barcode automatically adds that exact packaging unit (e.g. 6-Pack or 24-Carton).',
      'If internet drops, POS queues checkouts offline and automatically syncs when back online.',
    ],
    snapshotImageUrl: '/src/assets/images/snapshot_pos_terminal_1796833557896.jpg',
    snapshotAlt: 'SkymaxPOS Point of Sale terminal showing barcode scan bar, multi-unit product cards, active cart, and Charge / Pay button',
    snapshotCallouts: [
      { stepNumber: 1, x: 24, y: 4 },
      { stepNumber: 2, x: 30, y: 12 },
      { stepNumber: 3, x: 21, y: 35 },
      { stepNumber: 4, x: 82, y: 34 },
      { stepNumber: 5, x: 86, y: 92 },
    ],
    snapshotHeaderTitle: 'POS Terminal — Main Branch',
    snapshotHeaderAction: 'Active Shift: Open',
    snapshotRegions: [
      {
        id: 'shift_banner',
        calloutNumber: 1,
        x: 3,
        y: 12,
        w: 58,
        h: 11,
        title: 'Search / Scan Barcode (F2)  |  Camera Scan',
        subtitle: 'Type product name, SKU, or 3*BARCODE multiplier',
        tone: 'surface',
      },
      {
        id: 'catalog_grid',
        calloutNumber: 2,
        x: 3,
        y: 26,
        w: 58,
        h: 70,
        title: 'Sellable Catalog Grid (Unit-Aware Cards)',
        tone: 'neutral',
        rows: [
          'Coca-Cola 350ml   [BTL 3.00]  [PACK 16.00]  [CTN 60.00]   In Stock: 142 BTL',
          'Chicken Burger Meal (Bundle)              46.00           Avail: 10 SET',
          'Sugar 1 KG Pack                           24.00           In Stock: 48.5 KG',
          'Same-Day Express Delivery (Service)       25.00           Untracked',
        ],
      },
      {
        id: 'customer_tier',
        calloutNumber: 3,
        x: 63,
        y: 12,
        w: 34,
        h: 15,
        title: 'Customer & Tier Selector',
        subtitle: 'Walk-in Customer  |  Retail / Wholesale Tier',
        tone: 'surface',
      },
      {
        id: 'active_cart',
        calloutNumber: 4,
        x: 63,
        y: 30,
        w: 34,
        h: 44,
        title: 'Active Order Cart (3 Lines)',
        tone: 'neutral',
        rows: [
          '1 x Coca-Cola [PACK x6]   16.00',
          '2 x Chicken Burger [PCS]  90.00',
          'Discount: -5.00  |  Hold (F8)',
        ],
      },
      {
        id: 'charge_btn',
        calloutNumber: 5,
        x: 63,
        y: 77,
        w: 34,
        h: 19,
        title: 'Charge / Pay (F9) — 101.00',
        subtitle: 'Cash / MoMo / Card / Split -> Print or PDF Receipt',
        tone: 'primary',
      },
    ],
  },
  {
    id: 'products_uom',
    chapterNumber: '02',
    title: 'Products, Classification & Units of Measure (UOM)',
    shortLabel: 'Catalog & UOM',
    modulePath: 'Catalog & Stock -> Products & Catalog',
    requiredPermissions: 'products.create, products.edit',
    summary:
      'Configure standard or custom UOMs, classify inventory items, enforce unique product names, assign multi-unit packaging conversions, and bulk import spreadsheets.',
    ledgerImpact:
      'All inventory ledger math normalizes to each product Base Unit (e.g. Bottle, KG, Tablet). Duplicate product names are blocked automatically across the catalog.',
    steps: [
      {
        stepNumber: 1,
        title: 'Configure Units of Measure (UOM)',
        instruction:
          'Click Manage UOMs on Products & Catalog, click Load 19 Standard Units if starting fresh, or create custom UOM codes.',
      },
      {
        stepNumber: 2,
        title: 'Choose Item Classification',
        instruction:
          'Click New Item, choose Sellable, Raw Material, Consumable, Packaging, Component, or Service to auto-set tracking flags.',
      },
      {
        stepNumber: 3,
        title: 'Set Unique Name, SKU & Base Pricing',
        instruction:
          'Enter a unique Item Name (duplicates trigger an immediate error), unique SKU, Base Unit, Cost Price, and Selling Price.',
      },
      {
        stepNumber: 4,
        title: 'Add Multiple Packaging & Selling Units',
        instruction:
          'Open Units & Packaging tab to add Pack/Carton/Box conversions (e.g. 1 Carton = 24 Bottles), unit prices, and dedicated barcodes.',
      },
      {
        stepNumber: 5,
        title: 'Assign Branches, Bundles & Save (or Bulk Import)',
        instruction:
          'Select Available Branches, configure optional Bundle Kit items, and click Save Item (or use Import Excel / CSV).',
      },
    ],
    proTips: [
      'Conversion factors belong to each product individually (1 Carton of Water = 24 BTL; 1 Bag of Sugar = 50 KG).',
      'Catalog validation enforces unique item names case-insensitively across manual forms, duplicates, and Excel/CSV imports.',
    ],
    snapshotImageUrl: '/src/assets/images/snapshot_products_uom_1796833559159.jpg',
    snapshotAlt: 'SkymaxPOS Products & Catalog modal showing classification flags, unique SKU/Base Unit, and packaging conversion table',
    snapshotCallouts: [
      { stepNumber: 1, x: 92, y: 6 },
      { stepNumber: 2, x: 38, y: 29 },
      { stepNumber: 3, x: 39, y: 40 },
      { stepNumber: 4, x: 46, y: 60 },
      { stepNumber: 5, x: 63, y: 82 },
    ],
    snapshotHeaderTitle: 'Register New Catalog / Inventory Item',
    snapshotHeaderAction: 'Manage UOMs (19)',
    snapshotRegions: [
      {
        id: 'uom_button',
        calloutNumber: 1,
        x: 3,
        y: 12,
        w: 94,
        h: 13,
        title: 'Manage UOMs  |  Classification: Sellable Product / Raw Material / Consumable / Service',
        subtitle: 'Flags: [x] Can Sell  [x] Track Inventory  [x] Can Purchase  [ ] Allow Decimal Qty',
        tone: 'surface',
      },
      {
        id: 'core_fields',
        calloutNumber: 2,
        x: 3,
        y: 28,
        w: 46,
        h: 34,
        title: 'Core Identity & Pricing',
        tone: 'neutral',
        rows: [
          'Item Name *: Coca-Cola 350ml (Unique Check)',
          'SKU *: COKE-350   |   Base Unit: BTL',
          'Cost: 2.00  |  Sell: 3.00  |  Min Stock: 24',
        ],
      },
      {
        id: 'unit_rows',
        calloutNumber: 3,
        x: 51,
        y: 28,
        w: 46,
        h: 34,
        title: 'Units & Packaging Conversions',
        tone: 'accent',
        rows: [
          'BTL (Base)  x1   Sell 3.00   Barcode: ...010',
          'PACK        x6   Sell 16.00  Barcode: ...065',
          'CTN         x24  Sell 60.00  Barcode: ...249',
        ],
      },
      {
        id: 'branches_bundle',
        calloutNumber: 4,
        x: 3,
        y: 65,
        w: 62,
        h: 31,
        title: 'Branch Availability & Bundle Kit Tab',
        tone: 'neutral',
        rows: [
          'Branches: [x] Accra Main   [x] Kumasi Warehouse',
          'Bundle Mode: Off (or Components Deducted on Sale)',
          'Bulk Alternative: Import Excel / CSV Template',
        ],
      },
      {
        id: 'save_product',
        calloutNumber: 5,
        x: 67,
        y: 65,
        w: 30,
        h: 31,
        title: 'Save Catalog Item',
        subtitle: 'Validates unique name, SKU & unit factors',
        tone: 'primary',
      },
    ],
  },
  {
    id: 'adding_stock',
    chapterNumber: '03',
    title: 'Adding Product Stock (Adjustments & Purchasing)',
    shortLabel: 'Add Stock & POs',
    modulePath: 'Catalog & Stock -> Branch Inventory / Purchases',
    requiredPermissions: 'inventory.adjust, purchases.create, purchases.approve',
    summary:
      'Add initial or manual stock directly in Branch Inventory, or receive supplier deliveries through approved Purchase Orders with automatic Weighted Average Cost updates.',
    ledgerImpact:
      'Credits base-unit stock at the selected branch, logs opening_stock / adjustment_add / purchase_receipt movements, and recalculates Weighted Average Cost (WAC).',
    steps: [
      {
        stepNumber: 1,
        title: 'Quick Stock Entry via Adjust Stock',
        instruction:
          'Open Branch Inventory -> Current Stock, click Adjust Stock (or Bulk Adjust), pick the product and movement type (Opening Stock or Adjustment Add).',
      },
      {
        stepNumber: 2,
        title: 'Enter Unit Quantity & Reason',
        instruction:
          'Pick the counting unit (e.g. Carton or Base Unit), enter quantity, optional storage bin location, and audit reason, then save.',
      },
      {
        stepNumber: 3,
        title: 'Create Supplier Purchase Order',
        instruction:
          'For restocking from vendors, open Transactions -> Purchases, click New Purchase Order, select Supplier, and add products in purchase units.',
      },
      {
        stepNumber: 4,
        title: 'Include Costs & Submit for Approval',
        instruction:
          'Enter supplier unit cost, discount/tax, and optional landed freight cost, then save Draft or click Submit for Approval.',
      },
      {
        stepNumber: 5,
        title: 'Confirm Goods Receipt (WAC Update)',
        instruction:
          'Approve the PO and click Confirm Goods Receipt to receive converted base units into stock and recalculate Weighted Average Cost.',
      },
    ],
    proTips: [
      'Receiving 10 Cartons (24 BTL/CTN) automatically adds 240 Bottles to branch inventory.',
      'Use Bulk Adjust in Branch Inventory to enter opening balances for dozens of SKUs at once.',
    ],
    snapshotImageUrl: '/src/assets/images/snapshot_stock_intake_1796833558817.jpg',
    snapshotAlt: 'SkymaxPOS Stock Intake and Purchase Order screen showing KPI strip, distributor PO table, landed freight cost box, and Confirm Goods Receipt',
    snapshotCallouts: [
      { stepNumber: 1, x: 25, y: 19 },
      { stepNumber: 2, x: 54, y: 63 },
      { stepNumber: 3, x: 30, y: 36 },
      { stepNumber: 4, x: 65, y: 74 },
      { stepNumber: 5, x: 89, y: 92 },
    ],
    snapshotHeaderTitle: 'Stock Intake — Branch Inventory & Purchase Orders',
    snapshotHeaderAction: 'New Purchase Order',
    snapshotRegions: [
      {
        id: 'adjust_modal',
        calloutNumber: 1,
        x: 3,
        y: 12,
        w: 45,
        h: 50,
        title: 'Branch Inventory -> Adjust Stock',
        tone: 'neutral',
        rows: [
          'Product: Coca-Cola 350ml (Current: 120 BTL)',
          'Operation: Opening Stock / Adjustment Add',
          'Unit: CTN (x24)  |  Qty: 5 -> +120 BTL',
          'Bin: Aisle A-2  |  Reason: Opening count',
        ],
      },
      {
        id: 'apply_adj',
        calloutNumber: 2,
        x: 3,
        y: 65,
        w: 45,
        h: 31,
        title: 'Apply Stock Adjustment / Bulk Adjust',
        subtitle: 'Posts ledger entry immediately for active branch',
        tone: 'success',
      },
      {
        id: 'po_header',
        calloutNumber: 3,
        x: 51,
        y: 12,
        w: 46,
        h: 24,
        title: 'Purchase Order #PO-2026-041',
        subtitle: 'Supplier: Accra Beverage Distributors  |  Status: Approved',
        tone: 'surface',
      },
      {
        id: 'po_lines',
        calloutNumber: 4,
        x: 51,
        y: 39,
        w: 46,
        h: 32,
        title: 'Order Lines & Landed Cost Allocation',
        tone: 'neutral',
        rows: [
          '10 x Coca-Cola [CTN x24 = 240 BTL] @ 48.00',
          'Landed Freight: 50.00 (Allocated into WAC)',
        ],
      },
      {
        id: 'receive_po',
        calloutNumber: 5,
        x: 51,
        y: 74,
        w: 46,
        h: 22,
        title: 'Confirm Goods Receipt',
        subtitle: 'Credits +240 BTL & updates Weighted Average Cost',
        tone: 'primary',
      },
    ],
  },
  {
    id: 'inventory_ops',
    chapterNumber: '04',
    title: 'Inventory Engine, Consumables, Conversions & Stocktakes',
    shortLabel: 'Inventory Engine',
    modulePath: 'Catalog & Stock -> Branch Inventory',
    requiredPermissions: 'inventory.view, inventory.consumables.issue, inventory.convert',
    summary:
      'Manage non-sellable consumables issuance, break bulk cartons or repack bags, monitor FEFO batch expiries, run barcode cycle counts, and audit the stock ledger.',
    ledgerImpact:
      'Every operation writes immutable Stock Movements (internal_issuance, conversion_out/in, stock_count, damaged, expired) in Base Units.',
    steps: [
      {
        stepNumber: 1,
        title: 'Monitor Current Branch Stock',
        instruction:
          'Use the Current Stock tab to filter by classification (Raw Material, Consumable, Sellable) and spot Low Stock alerts.',
      },
      {
        stepNumber: 2,
        title: 'Issue Non-Sellable Consumables',
        instruction:
          'Open Consumables & Internal Use, click Record Issuance / Consumption, pick shopping bags or supplies, department, and quantity.',
      },
      {
        stepNumber: 3,
        title: 'Run Stock Conversions & Repacking',
        instruction:
          'Open Conversions & Repacking, click New Conversion (e.g. Carton Break: 5 CTN -> 120 BTL, or Bulk Repack: 50 KG Sack -> 50 x 1 KG bags).',
      },
      {
        stepNumber: 4,
        title: 'Track Batches & Expiry Dates (FEFO)',
        instruction:
          'Open Batches & Expiry to log lot numbers and expiry dates; write off expired batches safely with audit reasons.',
      },
      {
        stepNumber: 5,
        title: 'Perform Barcode Cycle Counts & Check Ledger',
        instruction:
          'Start a Cycle Count (Stocktake) to scan shelf quantities and approve variances, then review full history in Stock Ledger.',
      },
    ],
    proTips: [
      'Repacking automatically factors in optional packaging materials consumed (e.g. 50 pouches) and repacking labor cost.',
      'You can export the full Stock Ledger at any time to CSV with user, timestamp, and before/after balances.',
    ],
    snapshotImageUrl: '/src/assets/images/snapshot_inventory_engine_1796833560026.jpg',
    snapshotAlt: 'SkymaxPOS Branch Inventory Operations screen showing 6 tabs, Consumables Issuance, Carton Break Conversion, and Audit Ledger',
    snapshotCallouts: [
      { stepNumber: 1, x: 20, y: 11 },
      { stepNumber: 2, x: 35, y: 36 },
      { stepNumber: 3, x: 75, y: 36 },
      { stepNumber: 4, x: 56, y: 11 },
      { stepNumber: 5, x: 42, y: 70 },
    ],
    snapshotHeaderTitle: 'Branch Inventory — 6-Tab Operations Suite',
    snapshotHeaderAction: 'Export Ledger CSV',
    snapshotRegions: [
      {
        id: 'inv_tabs',
        calloutNumber: 1,
        x: 3,
        y: 12,
        w: 94,
        h: 11,
        title: 'Current Stock  |  Consumables & Internal Use  |  Conversions & Repacking  |  Ledger  |  Batches  |  Stocktakes',
        tone: 'dark',
      },
      {
        id: 'consumables_card',
        calloutNumber: 2,
        x: 3,
        y: 26,
        w: 45,
        h: 33,
        title: 'Consumables & Internal Issuance',
        tone: 'neutral',
        rows: [
          'Item: Shopping Bags Med (Stock: 500 PCS)',
          'Operation: Internal Issuance (-100 PCS)',
          'Issued To: Front Checkout Counter',
        ],
      },
      {
        id: 'conversion_card',
        calloutNumber: 3,
        x: 50,
        y: 26,
        w: 47,
        h: 33,
        title: 'Stock Conversion & Repacking',
        tone: 'accent',
        rows: [
          'Source Out: 5 CTN Coca-Cola (-120 BTL)',
          'Target In: 120 BTL Coca-Cola (+120 BTL)',
          'Packaging Used / Wastage: 0  |  Cost Rebalanced',
        ],
      },
      {
        id: 'batches_stocktake',
        calloutNumber: 4,
        x: 3,
        y: 62,
        w: 45,
        h: 34,
        title: 'FEFO Batches & Barcode Stocktake',
        tone: 'surface',
        rows: [
          'LOT-2026-A  Exp: 2026-08-15  (Healthy: 60 PCS)',
          'Stocktake #STK-09: Variance +2 PCS -> Approve',
        ],
      },
      {
        id: 'ledger_table',
        calloutNumber: 5,
        x: 50,
        y: 62,
        w: 47,
        h: 34,
        title: 'Immutable Stock Movement Ledger',
        tone: 'neutral',
        rows: [
          'conversion_out  -120 BTL  (Prev 240 -> New 120)',
          'internal_issuance  -100 PCS  (Front Desk)',
          'stock_count  +2 PCS  (Approved Cycle Count)',
        ],
      },
    ],
  },
  {
    id: 'stock_transfers',
    chapterNumber: '05',
    title: 'Inter-Branch Stock Transfers',
    shortLabel: 'Stock Transfers',
    modulePath: 'Catalog & Stock -> Stock Transfers',
    requiredPermissions: 'inventory.transfer, inventory.approve',
    summary:
      'Move stock cleanly across branches with multi-stage approval, dispatch transit checkpoints, partial or damaged receipt verification, and branch inventory isolation.',
    ledgerImpact:
      'Deducts transfer_out from Source Branch upon Dispatch and credits transfer_in to Destination Branch upon Confirm Receipt.',
    steps: [
      {
        stepNumber: 1,
        title: 'Create Transfer Request',
        instruction:
          'Go to Stock Transfers, click New Transfer Request, select Source Branch, Destination Branch, and shelf locations.',
      },
      {
        stepNumber: 2,
        title: 'Add Items & Packaging Units',
        instruction:
          'Pick products available at the source branch, select transfer unit (e.g. Carton or KG), enter requested quantity, and submit.',
      },
      {
        stepNumber: 3,
        title: 'Approve Transfer Request',
        instruction:
          'An authorized manager inspects the Pending Approval request and clicks Approve Transfer.',
      },
      {
        stepNumber: 4,
        title: 'Dispatch & Update Transit Checkpoints',
        instruction:
          'Origin branch clicks Dispatch Transfer (deducting source stock), assigns carrier/ETA, and logs checkpoints while in transit.',
      },
      {
        stepNumber: 5,
        title: 'Confirm Receipt at Destination',
        instruction:
          'Destination branch opens the transfer, clicks Confirm Receipt, enters received vs damaged quantities, and posts stock into destination shelves.',
      },
    ],
    proTips: [
      'Partial receipts are supported — remaining units stay open until fully received or closed.',
      'Print transfer waybills from the inspection modal using the Print Waybill button.',
    ],
    snapshotImageUrl: '/src/assets/images/snapshot_stock_transfers_1796833561353.jpg',
    snapshotAlt: 'SkymaxPOS Inter-Branch Stock Transfers screen showing status stepper, route header, line items, and Confirm Receipt button',
    snapshotCallouts: [
      { stepNumber: 1, x: 74, y: 18 },
      { stepNumber: 2, x: 42, y: 50 },
      { stepNumber: 3, x: 32, y: 20 },
      { stepNumber: 4, x: 44, y: 20 },
      { stepNumber: 5, x: 79, y: 94 },
    ],
    snapshotHeaderTitle: 'Inter-Branch Stock Transfers — Accra -> Kumasi',
    snapshotHeaderAction: 'New Transfer Request',
    snapshotRegions: [
      {
        id: 'trf_header',
        calloutNumber: 1,
        x: 3,
        y: 12,
        w: 94,
        h: 13,
        title: 'Route: Accra Main Branch  --->  Kumasi Warehouse   |   Status: Dispatched / In Transit',
        subtitle: 'Carrier: Express Fleet Van #4  |  Checkpoint: Arrived at Transit Hub',
        tone: 'surface',
      },
      {
        id: 'trf_items',
        calloutNumber: 2,
        x: 3,
        y: 28,
        w: 58,
        h: 40,
        title: 'Transfer Line Items',
        tone: 'neutral',
        rows: [
          'Coca-Cola 350ml   Req: 5 CTN (120 BTL)   Rcvd: 5 CTN   Dmg: 0',
          'Shopping Bags     Req: 2 PACK (200 PCS)  Rcvd: 2 PACK  Dmg: 0',
          'Granulated Sugar  Req: 2 BAG (100 KG)    Rcvd: 2 BAG   Dmg: 0',
        ],
      },
      {
        id: 'trf_pipeline',
        calloutNumber: 3,
        x: 63,
        y: 28,
        w: 34,
        h: 40,
        title: 'Approval & Dispatch Controls',
        tone: 'neutral',
        rows: [
          '1. Requested (Pending Approval)',
          '2. Approved by Branch Manager',
          '3. Dispatched (transfer_out posted)',
          '4. Transit Checkpoints Updated',
        ],
      },
      {
        id: 'trf_waybill',
        calloutNumber: 4,
        x: 3,
        y: 71,
        w: 44,
        h: 25,
        title: 'Print Transfer Waybill / Put-Away Bin',
        subtitle: 'Destination Storage Bin: Kumasi Cold Room B-1',
        tone: 'surface',
      },
      {
        id: 'trf_receive',
        calloutNumber: 5,
        x: 49,
        y: 71,
        w: 48,
        h: 25,
        title: 'Confirm Receipt at Destination',
        subtitle: 'Posts transfer_in ledger entries & updates destination stock',
        tone: 'success',
      },
    ],
  },
  {
    id: 'manufacturing_bom',
    chapterNumber: '06',
    title: 'Bill of Materials (BOM) & Production Runs',
    shortLabel: 'BOM & Production',
    modulePath: 'CRM & Production -> Manufacturing (BOM)',
    requiredPermissions: 'manufacturing.view, manufacturing.manage',
    summary:
      'Build multi-ingredient recipes and assembly BOMs with unit conversions, overhead costs, bottleneck availability checks, and full production order execution.',
    ledgerImpact:
      'Completing a production run deducts raw materials/packaging (production_consumption) and credits finished goods (production_output) with rolled-up unit cost.',
    steps: [
      {
        stepNumber: 1,
        title: 'Create Recipe / BOM',
        instruction:
          'Open Manufacturing (BOM) -> Recipes & BOMs and click Create BOM / Recipe.',
      },
      {
        stepNumber: 2,
        title: 'Select Output Product & Workflow Mode',
        instruction:
          'Pick the Finished Product, choose Production BOM (batch manufacture) or Sale Deduction Recipe (auto-deduct at POS checkout), yield qty, and overhead.',
      },
      {
        stepNumber: 3,
        title: 'Add Raw Materials & Packaging Components',
        instruction:
          'Select BOM-eligible items (e.g. 150 G Chicken, 1 PCS Wrapper); the cost engine computes material cost, unit cost, and max available units.',
      },
      {
        stepNumber: 4,
        title: 'Schedule or Execute Production Run',
        instruction:
          'Open Production Orders, click New Production Order (or Execute Production Run Now), pick the BOM, and enter batch count.',
      },
      {
        stepNumber: 5,
        title: 'Complete Run & Record Batch / Wastage',
        instruction:
          'Click Complete Production, confirm Actual Output, Wastage, and optional Batch # / Expiry Date to update branch stock.',
      },
    ],
    proTips: [
      'Sale Deduction Recipes let restaurants or bakeries sell made-to-order items at POS while automatically deducting ingredients.',
      'Only items with BOM / Recipe Component enabled appear in component dropdowns.',
    ],
    snapshotImageUrl: '/src/assets/images/snapshot_manufacturing_bom_1796833561415.jpg',
    snapshotAlt: 'SkymaxPOS Manufacturing and Bill of Materials screen showing recipe builder, component cost table, availability check, and Complete Production Run',
    snapshotCallouts: [
      { stepNumber: 1, x: 32, y: 23 },
      { stepNumber: 2, x: 32, y: 15 },
      { stepNumber: 3, x: 44, y: 50 },
      { stepNumber: 4, x: 86, y: 24 },
      { stepNumber: 5, x: 90, y: 95 },
    ],
    snapshotHeaderTitle: 'Manufacturing & Bill of Materials (BOM)',
    snapshotHeaderAction: 'Create BOM / Recipe',
    snapshotRegions: [
      {
        id: 'bom_header',
        calloutNumber: 1,
        x: 3,
        y: 12,
        w: 94,
        h: 12,
        title: 'Recipe: Chicken Burger (FG-BURGER)  |  Mode: Production / Sale Deduction  |  Yield: 1 PCS  |  Max Available: 10 Units',
        tone: 'surface',
      },
      {
        id: 'bom_components',
        calloutNumber: 2,
        x: 3,
        y: 27,
        w: 58,
        h: 41,
        title: 'BOM Components & Cost Rollup',
        tone: 'neutral',
        rows: [
          'Chicken Breast      150 G      Cost: 12.00',
          'Burger Bun          1 PCS      Cost: 4.00',
          'Lettuce & Tomato    50 G       Cost: 1.00',
          'Food Wrapper (Pkg)  1 PCS      Cost: 1.50   + Overhead 1.00 = 19.50',
        ],
      },
      {
        id: 'bom_avail',
        calloutNumber: 3,
        x: 63,
        y: 27,
        w: 34,
        h: 41,
        title: 'Ingredient Availability Check',
        tone: 'warning',
        rows: [
          'Chicken Stock: 1,500 G -> 10 Burgers',
          'Burger Buns: 12 PCS -> 12 Burgers',
          'Bottleneck: 10 Producible Units',
        ],
      },
      {
        id: 'prod_order',
        calloutNumber: 4,
        x: 3,
        y: 71,
        w: 58,
        h: 25,
        title: 'Production Order #PRD-014 (In Progress)',
        subtitle: 'Planned: 10 PCS  |  Actual Output: 10  |  Wastage: 0  |  Batch: LOT-CB-09',
        tone: 'surface',
      },
      {
        id: 'complete_run',
        calloutNumber: 5,
        x: 63,
        y: 71,
        w: 34,
        h: 25,
        title: 'Complete Production Run',
        subtitle: 'Deducts ingredients & credits +10 PCS Finished Goods',
        tone: 'primary',
      },
    ],
  },
  {
    id: 'returns_refunds',
    chapterNumber: '07',
    title: 'Sales Returns, Refunds & Restocking',
    shortLabel: 'Returns & Refunds',
    modulePath: 'Transactions -> Returns & Refunds',
    requiredPermissions: 'sales.refund, sales.approve',
    summary:
      'Look up any historical receipt, mark returned items as sellable Restock or Damaged write-off, and settle refunds via Cash, MoMo, or Store Credit.',
    ledgerImpact:
      'Approved refunds post refund_restock (adds stock back) or refund_damaged (records loss without restoring sellable count) and updates customer credit or drawer cash.',
    steps: [
      {
        stepNumber: 1,
        title: 'Search Original Receipt',
        instruction:
          'Open Transactions -> Returns & Refunds, click New Return / Refund, and enter the receipt Transaction Number.',
      },
      {
        stepNumber: 2,
        title: 'Set Return Quantities & Condition',
        instruction:
          'Choose how many units are returned per line and set condition to Restock (good condition) or Damaged (defective).',
      },
      {
        stepNumber: 3,
        title: 'Select Refund Settlement & Submit',
        instruction:
          'Pick Cash, Mobile Money, Card, or Store Credit, enter return reason, and submit for approval.',
      },
      {
        stepNumber: 4,
        title: 'Manager Approval',
        instruction:
          'Supervisor clicks Approve Refund to release funds/credit and commit inventory restock movements.',
      },
    ],
    proTips: [
      'Always use Damaged condition for opened or spoiled returns so your sellable POS count stays accurate.',
    ],
    snapshotImageUrl: '/snapshots/snapshot_returns_refunds.svg',
    snapshotAlt: 'SkymaxPOS Returns & Refunds screen showing receipt lookup, restock vs damaged condition selection, refund settlement, and approval',
    snapshotCallouts: [
      { stepNumber: 1, x: 36, y: 18 },
      { stepNumber: 2, x: 48, y: 42 },
      { stepNumber: 3, x: 84, y: 44 },
      { stepNumber: 4, x: 84, y: 78 },
    ],
    snapshotHeaderTitle: 'Sales Returns & Refund Authorization',
    snapshotHeaderAction: 'New Return / Refund',
    snapshotRegions: [
      {
        id: 'ret_lookup',
        calloutNumber: 1,
        x: 3,
        y: 12,
        w: 94,
        h: 13,
        title: 'Receipt Lookup: TXN-20261209-8841  |  Customer: Ama Mensah  |  Original Total: 101.00',
        tone: 'surface',
      },
      {
        id: 'ret_lines',
        calloutNumber: 2,
        x: 3,
        y: 28,
        w: 62,
        h: 44,
        title: 'Select Line Quantities & Condition',
        tone: 'neutral',
        rows: [
          'Coca-Cola 350ml [PACK]   Sold: 1   Return Qty: 1   Condition: [Restock]',
          'Chicken Burger [PCS]     Sold: 2   Return Qty: 0   Condition: [Damaged]',
        ],
      },
      {
        id: 'ret_method',
        calloutNumber: 3,
        x: 67,
        y: 28,
        w: 30,
        h: 44,
        title: 'Refund Method & Reason',
        tone: 'surface',
        rows: [
          'Method: Cash / MoMo / Store Credit',
          'Reason: Customer exchanged pack',
          'Refund Amount: 16.00',
        ],
      },
      {
        id: 'ret_approve',
        calloutNumber: 4,
        x: 3,
        y: 75,
        w: 94,
        h: 21,
        title: 'Submit Request  ->  Supervisor Approve Refund',
        subtitle: 'Posts refund_restock / refund_damaged movement & updates cash/credit ledger',
        tone: 'primary',
      },
    ],
  },
  {
    id: 'reports_audit',
    chapterNumber: '08',
    title: 'Reports, Custom Builder & Audit Logs',
    shortLabel: 'Reports & Audit',
    modulePath: 'Administration -> Reports & Analytics / Audit Logs',
    requiredPermissions: 'reports.view, auditLogs.view',
    summary:
      'Analyze multi-branch revenue, gross margin, COGS, stock valuation, supplier spend, and cash shifts across 7 interactive tabs, and export ready CSV or PDF reports.',
    ledgerImpact:
      'Read-only analytical reporting backed by live Firestore transactions, plus immutable Audit Logs tracking every sensitive user action.',
    steps: [
      {
        stepNumber: 1,
        title: 'Set Branch & Date Filters',
        instruction:
          'Open Administration -> Reports & Analytics, select a specific Branch or All Branches, and pick a Date Preset or custom date range.',
      },
      {
        stepNumber: 2,
        title: 'Explore 7 Dedicated Report Views',
        instruction:
          'Switch between Executive Overview, Sales & Customers, Products & Categories, Inventory & Transfers, Financial P&L, and Operations.',
      },
      {
        stepNumber: 3,
        title: 'Design Saved Templates in Custom Builder',
        instruction:
          'Open Custom Builder, choose a dataset (Sales, Inventory, Purchases, Expenses, Transfers), toggle columns, and save reusable templates.',
      },
      {
        stepNumber: 4,
        title: 'Export CSV or Print / Download PDF',
        instruction:
          'Click Export CSV or Print / PDF in any tab to download formatted statements for management or accountants.',
      },
      {
        stepNumber: 5,
        title: 'Inspect Immutable Audit Logs',
        instruction:
          'Open Administration -> Audit Logs to filter security, price change, inventory adjustment, and role permission events.',
      },
    ],
    proTips: [
      'Financial P&L automatically compares Sales Revenue minus COGS (Cost of Goods Sold) minus Operating Expenses.',
    ],
    snapshotImageUrl: '/snapshots/snapshot_reports_audit.svg',
    snapshotAlt: 'SkymaxPOS Reports & Analytics screen showing branch/date filters, 7 report tabs, KPI cards, revenue chart, custom report builder, and audit trail',
    snapshotCallouts: [
      { stepNumber: 1, x: 42, y: 14 },
      { stepNumber: 2, x: 42, y: 22 },
      { stepNumber: 3, x: 82, y: 54 },
      { stepNumber: 4, x: 91, y: 4 },
      { stepNumber: 5, x: 44, y: 86 },
    ],
    snapshotHeaderTitle: 'Reports & Analytics — 7-Tab Intelligence Suite',
    snapshotHeaderAction: 'Export CSV / Print PDF',
    snapshotRegions: [
      {
        id: 'rep_filters',
        calloutNumber: 1,
        x: 3,
        y: 12,
        w: 94,
        h: 11,
        title: 'Branch: All Branches  |  Period: This Month  |  Status: All  |  Search...',
        tone: 'surface',
      },
      {
        id: 'rep_tabs',
        calloutNumber: 2,
        x: 3,
        y: 25,
        w: 94,
        h: 10,
        title: 'Overview  |  Sales  |  Products  |  Inventory & Transfers  |  Financial P&L  |  Operations  |  Custom Builder',
        tone: 'dark',
      },
      {
        id: 'rep_kpis',
        calloutNumber: 3,
        x: 3,
        y: 38,
        w: 58,
        h: 32,
        title: 'Revenue, Gross Profit & Stock Valuation KPIs',
        tone: 'neutral',
        rows: [
          'Net Sales: 48,920.00   |   COGS: 31,400.00   |   Gross Margin: 35.8%',
          'Inventory Cost Valuation: 112,350.00  |  Low Stock SKUs: 4',
        ],
      },
      {
        id: 'rep_builder',
        calloutNumber: 4,
        x: 63,
        y: 38,
        w: 34,
        h: 32,
        title: 'Custom Report Builder',
        tone: 'accent',
        rows: [
          'Dataset: Inventory / Sales / POs',
          'Columns: SKU, Qty, Cost, Value',
          'Saved Template -> Run & Export',
        ],
      },
      {
        id: 'rep_export',
        calloutNumber: 5,
        x: 3,
        y: 73,
        w: 94,
        h: 23,
        title: 'Export CSV  |  Print / Download Structured PDF  |  Administration -> Audit Logs',
        subtitle: 'Tracks product.price_change, inventory.adjust, transfer.receive, user.access_update',
        tone: 'primary',
      },
    ],
  },
];
