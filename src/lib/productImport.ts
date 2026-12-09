import readXlsxFile from 'read-excel-file/browser';
import writeXlsxFile, { type Sheet as WriteSheet, type SheetData } from 'write-excel-file/browser';
import { downloadCsvFile } from './csv';
import { toMinorUnits } from './money';
import { sanitizeHttpUrl } from './url';
import type {
  Category,
  ItemClassification,
  Product,
  ProductStatus,
  ProductUnitConfig,
  TaxCategory,
} from '../types/pos';
import {
  getProductCapabilityDefaults,
  normalizeProductNameKey,
  normalizeUomCode,
  roundStockQty,
} from './inventoryEngineMath';

export type ImportTargetField =
  | 'name'
  | 'sku'
  | 'barcode'
  | 'category'
  | 'brand'
  | 'itemType'
  | 'canSell'
  | 'trackInventory'
  | 'unit'
  | 'costPrice'
  | 'sellingPrice'
  | 'wholesalePrice'
  | 'packUnit'
  | 'packConversion'
  | 'packSellingPrice'
  | 'packBarcode'
  | 'taxCategory'
  | 'minimumStock'
  | 'initialStock'
  | 'description'
  | 'imageUrl'
  | 'status';

export interface ImportFieldDefinition {
  key: ImportTargetField;
  label: string;
  required: boolean;
  description: string;
}

export const PRODUCT_IMPORT_FIELDS: ImportFieldDefinition[] = [
  { key: 'name', label: 'Product Name', required: true, description: '1-180 characters' },
  { key: 'sku', label: 'SKU', required: true, description: 'Unique code (uppercased, max 64 chars)' },
  { key: 'sellingPrice', label: 'Selling Price', required: false, description: 'Retail unit price (>= 0, 0 for non-sellables)' },
  { key: 'costPrice', label: 'Cost Price', required: false, description: 'Purchase cost (>= 0, default 0)' },
  { key: 'wholesalePrice', label: 'Wholesale Price', required: false, description: 'Optional bulk price' },
  { key: 'itemType', label: 'Item Type', required: false, description: 'sellable, raw_material, consumable, packaging, component, service' },
  { key: 'canSell', label: 'Can Sell (POS)', required: false, description: 'true or false (defaults by item type)' },
  { key: 'trackInventory', label: 'Track Inventory', required: false, description: 'true or false (defaults by item type)' },
  { key: 'barcode', label: 'Barcode / EAN', required: false, description: 'Base unit UPC, EAN-13, or Code 128' },
  { key: 'category', label: 'Category', required: false, description: 'Category name' },
  { key: 'brand', label: 'Brand', required: false, description: 'Manufacturer or brand' },
  { key: 'unit', label: 'Base Unit (UOM)', required: false, description: 'e.g. PCS, BTL, KG, LTR, M, TAB (default PCS)' },
  { key: 'packUnit', label: 'Secondary Pack Unit', required: false, description: 'Optional pack unit e.g. PACK, CTN, BOX, BAG' },
  { key: 'packConversion', label: 'Pack Conversion Factor', required: false, description: 'Base units per 1 pack (e.g. 6, 24, 50)' },
  { key: 'packSellingPrice', label: 'Pack Selling Price', required: false, description: 'Selling price per secondary pack unit' },
  { key: 'packBarcode', label: 'Pack Barcode', required: false, description: 'Optional dedicated barcode for secondary pack' },
  { key: 'taxCategory', label: 'Tax Category', required: false, description: 'standard, exempt, or zero' },
  { key: 'minimumStock', label: 'Minimum Stock', required: false, description: 'Reorder point (default 5)' },
  { key: 'initialStock', label: 'Initial Stock', required: false, description: 'Opening qty in base unit at selected branch' },
  { key: 'description', label: 'Description', required: false, description: 'Up to 600 chars' },
  { key: 'imageUrl', label: 'Image URL', required: false, description: 'Optional HTTPS URL' },
  { key: 'status', label: 'Status', required: false, description: 'active or archived (default active)' },
];

export type ColumnMapping = Partial<Record<ImportTargetField, number>>;

export type DuplicateSkuMode = 'skip_existing' | 'update_existing' | 'error_existing';

export interface ParsedSpreadsheetData {
  fileName: string;
  sheetNames: string[];
  sheets: Record<string, string[][]>;
}

export interface NormalizedImportProduct {
  name: string;
  sku: string;
  barcode?: string;
  categoryName?: string;
  existingCategoryId?: string;
  brand?: string;
  itemType: ItemClassification;
  canSell: boolean;
  trackInventory: boolean;
  baseUnit: string;
  unit: string;
  units?: ProductUnitConfig[];
  costPriceMinor: number;
  sellingPriceMinor: number;
  wholesalePriceMinor?: number;
  taxCategory: TaxCategory;
  taxCategoryOverride?: boolean;
  minimumStock: number;
  initialStock: number;
  description?: string;
  imageUrl?: string;
  status: ProductStatus;
}

export interface EvaluatedImportRow {
  rowNumber: number; // 1-indexed spreadsheet row number (header = 1, first data = 2)
  raw: Record<string, string>;
  normalized: NormalizedImportProduct | null;
  action: 'create' | 'update' | 'skip' | 'error';
  existingProductId?: string;
  warnings: string[];
  errors: string[];
}

const HEADER_ALIASES: Record<ImportTargetField, string[]> = {
  name: ['name', 'product name', 'product', 'item name', 'item', 'title', 'description short'],
  sku: ['sku', 'product code', 'item code', 'code', 'part number', 'article code', 'ref'],
  barcode: ['barcode', 'ean', 'ean13', 'ean 13', 'upc', 'gtin', 'scan code', 'bar code'],
  category: ['category', 'category name', 'product category', 'department', 'group', 'cat'],
  brand: ['brand', 'manufacturer', 'make', 'vendor brand'],
  itemType: ['item type', 'classification', 'product type', 'type', 'item class'],
  canSell: ['can sell', 'sellable', 'pos enabled', 'sell at pos'],
  trackInventory: ['track inventory', 'inventory tracked', 'stock tracked'],
  unit: ['unit', 'base unit', 'uom', 'unit of measure', 'measure'],
  costPrice: ['cost', 'cost price', 'unit cost', 'buying price', 'purchase price', 'cogs'],
  sellingPrice: [
    'selling price',
    'sell price',
    'retail price',
    'price',
    'sale price',
    'unit price',
    'mrp',
    'selling',
  ],
  wholesalePrice: ['wholesale', 'wholesale price', 'bulk price', 'trade price'],
  packUnit: ['pack unit', 'secondary unit', 'packaging unit', 'carton unit', 'bulk unit'],
  packConversion: ['pack conversion', 'conversion factor', 'units per pack', 'pack size', 'qty per pack'],
  packSellingPrice: ['pack selling price', 'pack price', 'carton price', 'box price'],
  packBarcode: ['pack barcode', 'secondary barcode', 'carton barcode', 'box barcode'],
  taxCategory: ['tax', 'tax category', 'tax type', 'vat', 'tax status'],
  minimumStock: [
    'minimum stock',
    'min stock',
    'reorder level',
    'reorder point',
    'reorder',
    'min qty',
    'minimum reorder level',
  ],
  initialStock: [
    'initial stock',
    'opening stock',
    'stock',
    'quantity',
    'qty',
    'on hand',
    'opening qty',
    'branch stock',
  ],
  description: ['description', 'desc', 'details', 'notes', 'product description'],
  imageUrl: ['image url', 'image', 'photo url', 'photo', 'thumbnail', 'img'],
  status: ['status', 'state', 'active'],
};

function normalizeHeaderName(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[_\-./]+/g, ' ')
    .replace(/\s+/g, ' ');
}

/**
 * RFC 4180 CSV parser supporting UTF-8 BOM, quoted multiline values, escaped quotes,
 * and automatic comma vs semicolon delimiter detection when appropriate.
 */
export function parseCsvText(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) return [];

  // Detect delimiter from first non-empty line (comma vs semicolon)
  const firstLineEnd = text.search(/\r?\n/);
  const firstLine = firstLineEnd === -1 ? text : text.slice(0, firstLineEnd);
  let commaCount = 0;
  let semiCount = 0;
  let inFirstQuote = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') inFirstQuote = !inFirstQuote;
    else if (!inFirstQuote) {
      if (ch === ',') commaCount++;
      else if (ch === ';') semiCount++;
    }
  }
  const delimiter = semiCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  // Strip trailing completely empty rows
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c.trim() === '')) {
    rows.pop();
  }

  return rows;
}

function formatSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  return String(value).trim();
}

export async function parseSpreadsheetBuffer(
  buffer: ArrayBuffer,
  fileName: string
): Promise<ParsedSpreadsheetData> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv')) {
    const decoded = new TextDecoder('utf-8').decode(new Uint8Array(buffer));
    const rows = parseCsvText(decoded);
    return {
      fileName,
      sheetNames: ['CSV'],
      sheets: { CSV: rows },
    };
  }

  const parsedSheets = await readXlsxFile(buffer);
  const sheets: Record<string, string[][]> = {};
  const sheetNames: string[] = [];

  for (const entry of parsedSheets) {
    const normalizedRows = entry.data
      .map((row) => (Array.isArray(row) ? row.map(formatSpreadsheetCell) : []))
      .filter((row) => row.some((cell) => cell !== ''));
    if (normalizedRows.length > 0) {
      sheets[entry.sheet] = normalizedRows;
      sheetNames.push(entry.sheet);
    }
  }

  return {
    fileName,
    sheetNames,
    sheets,
  };
}

export function autoDetectColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const usedCols = new Set<number>();

  // Pass 1: exact normalized alias match
  for (const field of PRODUCT_IMPORT_FIELDS) {
    const aliases = HEADER_ALIASES[field.key];
    const matchIndex = headers.findIndex((h, idx) => {
      if (usedCols.has(idx)) return false;
      const norm = normalizeHeaderName(h);
      return aliases.includes(norm);
    });
    if (matchIndex !== -1) {
      mapping[field.key] = matchIndex;
      usedCols.add(matchIndex);
    }
  }

  // Pass 2: partial/contains match for remaining unmapped fields
  for (const field of PRODUCT_IMPORT_FIELDS) {
    if (mapping[field.key] !== undefined) continue;
    const aliases = HEADER_ALIASES[field.key];
    const matchIndex = headers.findIndex((h, idx) => {
      if (usedCols.has(idx)) return false;
      const norm = normalizeHeaderName(h);
      if (!norm) return false;
      return aliases.some((alias) => norm.includes(alias) || alias.includes(norm));
    });
    if (matchIndex !== -1) {
      mapping[field.key] = matchIndex;
      usedCols.add(matchIndex);
    }
  }

  return mapping;
}

function parseNumericPriceInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Remove common currency symbols, spaces, and thousands commas
  const cleaned = trimmed
    .replace(/^(gh₵|ghs|usd|eur|gbp|\$|€|£|₵)/i, '')
    .replace(/[\s,]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return num;
}

function parseTaxCategory(raw: string): { value: TaxCategory; valid: boolean } {
  const norm = raw.trim().toLowerCase();
  if (!norm || norm === 'standard' || norm === 'std' || norm === 'taxable' || norm === 'vat') {
    return { value: 'standard', valid: true };
  }
  if (norm === 'exempt' || norm === 'tax exempt' || norm === 'tax_exempt' || norm === 'none') {
    return { value: 'exempt', valid: true };
  }
  if (norm === 'zero' || norm === 'zero-rated' || norm === 'zero rated' || norm === '0' || norm === '0%') {
    return { value: 'zero', valid: true };
  }
  return { value: 'standard', valid: false };
}

function parseStatusValue(raw: string): { value: ProductStatus; valid: boolean } {
  const norm = raw.trim().toLowerCase();
  if (!norm || norm === 'active' || norm === 'enabled' || norm === '1' || norm === 'true') {
    return { value: 'active', valid: true };
  }
  if (norm === 'archived' || norm === 'inactive' || norm === 'disabled' || norm === '0' || norm === 'false') {
    return { value: 'archived', valid: true };
  }
  return { value: 'active', valid: false };
}

function parseItemTypeValue(raw: string): { value: ItemClassification; valid: boolean } {
  const norm = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!norm || norm === 'sellable' || norm === 'sellable_product' || norm === 'retail') {
    return { value: 'sellable', valid: true };
  }
  if (norm === 'raw_material' || norm === 'raw' || norm === 'ingredient') {
    return { value: 'raw_material', valid: true };
  }
  if (norm === 'consumable' || norm === 'internal' || norm === 'supply') {
    return { value: 'consumable', valid: true };
  }
  if (norm === 'packaging' || norm === 'packaging_material' || norm === 'package') {
    return { value: 'packaging', valid: true };
  }
  if (norm === 'component' || norm === 'assembly_component' || norm === 'part') {
    return { value: 'component', valid: true };
  }
  if (norm === 'service' || norm === 'non_physical') {
    return { value: 'service', valid: true };
  }
  return { value: 'sellable', valid: false };
}

function parseOptionalBoolean(raw: string): boolean | undefined {
  const norm = raw.trim().toLowerCase();
  if (!norm) return undefined;
  if (['true', 'yes', '1', 'y'].includes(norm)) return true;
  if (['false', 'no', '0', 'n'].includes(norm)) return false;
  return undefined;
}

export function evaluateImportRows(params: {
  rows: string[][];
  mapping: ColumnMapping;
  existingProducts: Product[];
  existingCategories: Category[];
  duplicateMode: DuplicateSkuMode;
  canUpdateExisting: boolean;
}): EvaluatedImportRow[] {
  if (params.rows.length <= 1) return [];

  const headers = params.rows[0];
  const dataRows = params.rows.slice(1);

  const existingBySku = new Map<string, Product>();
  const existingByName = new Map<string, Product>();
  for (const product of params.existingProducts) {
    existingBySku.set(product.sku.trim().toUpperCase(), product);
    const nKey = normalizeProductNameKey(product.name);
    if (nKey && !existingByName.has(nKey)) {
      existingByName.set(nKey, product);
    }
  }

  const categoryByName = new Map<string, Category>();
  for (const cat of params.existingCategories) {
    categoryByName.set(cat.name.trim().toLowerCase(), cat);
  }

  const seenSkusInFile = new Set<string>();
  const seenNamesInFile = new Set<string>();
  const results: EvaluatedImportRow[] = [];

  dataRows.forEach((cells, index) => {
    const rowNumber = index + 2;
    if (cells.every((c) => !String(c ?? '').trim())) return;

    const getCell = (field: ImportTargetField): string => {
      const colIdx = params.mapping[field];
      if (colIdx === undefined || colIdx < 0) return '';
      return String(cells[colIdx] ?? '').trim();
    };

    const rawRecord: Record<string, string> = {};
    headers.forEach((h, i) => {
      rawRecord[h || `Column ${i + 1}`] = String(cells[i] ?? '').trim();
    });

    const errors: string[] = [];
    const warnings: string[] = [];

    const name = getCell('name');
    const skuRaw = getCell('sku');
    const sku = skuRaw.toUpperCase();
    const barcode = getCell('barcode');
    const categoryName = getCell('category');
    const brand = getCell('brand');
    const itemTypeStr = getCell('itemType');
    const parsedItemType = parseItemTypeValue(itemTypeStr);
    if (itemTypeStr && !parsedItemType.valid) {
      warnings.push(`Unrecognized Item Type "${itemTypeStr}", defaulted to sellable.`);
    }
    const itemType = parsedItemType.value;
    const defaults = getProductCapabilityDefaults(itemType);

    const canSellParsed = parseOptionalBoolean(getCell('canSell'));
    const trackInvParsed = parseOptionalBoolean(getCell('trackInventory'));
    const canSell = canSellParsed !== undefined ? canSellParsed : defaults.canSell;
    const trackInventory =
      itemType === 'service'
        ? Boolean(trackInvParsed ?? false)
        : trackInvParsed !== undefined
          ? trackInvParsed
          : defaults.trackInventory;

    const rawUnit = getCell('unit') || 'PCS';
    const baseUnit = normalizeUomCode(rawUnit, 'PCS');
    const unit = baseUnit;
    const costStr = getCell('costPrice');
    const sellStr = getCell('sellingPrice');
    const wholesaleStr = getCell('wholesalePrice');
    const packUnit = getCell('packUnit');
    const packConversionStr = getCell('packConversion');
    const packSellingStr = getCell('packSellingPrice');
    const packBarcode = getCell('packBarcode');
    const taxStr = getCell('taxCategory');
    const minStockStr = getCell('minimumStock');
    const initStockStr = getCell('initialStock');
    const description = getCell('description');
    const imageUrl = getCell('imageUrl');
    const statusStr = getCell('status');

    const nameKey = normalizeProductNameKey(name);
    if (!name) errors.push('Product Name is required.');
    else if (name.length > 180) errors.push('Product Name exceeds 180 characters.');
    else if (seenNamesInFile.has(nameKey)) {
      errors.push(`Duplicate Product Name "${name}" inside import file.`);
    }
    if (nameKey) seenNamesInFile.add(nameKey);

    if (!sku) errors.push('SKU is required.');
    else if (sku.length > 64) errors.push('SKU exceeds 64 characters.');
    else if (seenSkusInFile.has(sku)) errors.push(`Duplicate SKU "${sku}" inside import file.`);

    if (sku) seenSkusInFile.add(sku);

    if (barcode.length > 64) errors.push('Barcode exceeds 64 characters.');
    if (packBarcode.length > 64) errors.push('Pack Barcode exceeds 64 characters.');
    if (brand.length > 100) errors.push('Brand exceeds 100 characters.');
    if (unit.length > 24) errors.push('Base Unit exceeds 24 characters.');
    if (description.length > 600) errors.push('Description exceeds 600 characters.');
    let safeImageUrl: string | undefined;
    if (imageUrl) {
      if (imageUrl.length > 1000) {
        errors.push('Image URL exceeds 1000 characters.');
      } else {
        const sanitized = sanitizeHttpUrl(imageUrl);
        if (!sanitized) {
          errors.push('Image URL must be a valid http:// or https:// URL.');
        } else {
          safeImageUrl = sanitized;
        }
      }
    }

    let costPrice = 0;
    if (costStr) {
      const parsedCost = parseNumericPriceInput(costStr);
      if (parsedCost === null || parsedCost < 0) {
        errors.push(`Invalid Cost Price "${costStr}".`);
      } else {
        costPrice = parsedCost;
      }
    }

    let sellingPrice = 0;
    if (!sellStr) {
      if (canSell) {
        errors.push('Selling Price is required for sellable items.');
      }
    } else {
      const parsedSell = parseNumericPriceInput(sellStr);
      if (parsedSell === null || parsedSell < 0) {
        errors.push(`Invalid Selling Price "${sellStr}".`);
      } else {
        sellingPrice = parsedSell;
      }
    }

    let wholesalePriceMinor: number | undefined;
    if (wholesaleStr) {
      const parsedWholesale = parseNumericPriceInput(wholesaleStr);
      if (parsedWholesale === null || parsedWholesale < 0) {
        errors.push(`Invalid Wholesale Price "${wholesaleStr}".`);
      } else {
        wholesalePriceMinor = toMinorUnits(parsedWholesale);
      }
    }

    let units: ProductUnitConfig[] | undefined;
    if (packUnit) {
      const packCode = normalizeUomCode(packUnit);
      const factor = Number(packConversionStr || '0');
      if (!Number.isFinite(factor) || factor <= 0) {
        errors.push(`Pack Conversion Factor must be > 0 when Pack Unit "${packUnit}" is set.`);
      } else {
        const parsedPackSell = packSellingStr
          ? parseNumericPriceInput(packSellingStr)
          : roundStockQty(sellingPrice * factor, 2);
        if (parsedPackSell === null || parsedPackSell < 0) {
          errors.push(`Invalid Pack Selling Price "${packSellingStr}".`);
        } else {
          units = [
            {
              unitCode: baseUnit,
              unitName: baseUnit,
              conversionFactor: 1,
              sellingPriceMinor: toMinorUnits(sellingPrice),
              wholesalePriceMinor,
              minSellQty: 1,
              barcode: barcode || undefined,
              allowSelling: canSell,
              allowPurchasing: defaults.canPurchase,
              isDefaultSelling: true,
              isDefaultPurchase: true,
              isActive: true,
            },
            {
              unitCode: packCode,
              unitName: packUnit.trim(),
              conversionFactor: roundStockQty(factor, 4),
              sellingPriceMinor: toMinorUnits(parsedPackSell),
              minSellQty: 1,
              barcode: packBarcode || undefined,
              allowSelling: canSell,
              allowPurchasing: defaults.canPurchase,
              isDefaultSelling: false,
              isDefaultPurchase: false,
              isActive: true,
            },
          ];
        }
      }
    }

    const parsedTax = parseTaxCategory(taxStr);
    if (taxStr && !parsedTax.valid) {
      warnings.push(`Unrecognized tax "${taxStr}", defaulted to System Settings.`);
    }
    const taxCategoryOverride = Boolean(taxStr && parsedTax.valid);

    let minimumStock = 5;
    if (minStockStr) {
      const parsedMin = Number(minStockStr.replace(/,/g, ''));
      if (!Number.isFinite(parsedMin) || parsedMin < 0) {
        errors.push(`Invalid Minimum Stock "${minStockStr}".`);
      } else {
        minimumStock = roundStockQty(parsedMin);
      }
    }

    let initialStock = 0;
    if (initStockStr) {
      const parsedInit = Number(initStockStr.replace(/,/g, ''));
      if (!Number.isFinite(parsedInit) || parsedInit < 0) {
        errors.push(`Invalid Initial Stock "${initStockStr}".`);
      } else {
        initialStock = roundStockQty(parsedInit);
      }
    }

    const parsedStatus = parseStatusValue(statusStr);
    if (statusStr && !parsedStatus.valid) {
      warnings.push(`Unrecognized status "${statusStr}", defaulted to active.`);
    }

    const matchedCategory = categoryName
      ? categoryByName.get(categoryName.trim().toLowerCase())
      : undefined;

    const existingProduct = sku ? existingBySku.get(sku) : undefined;
    let action: EvaluatedImportRow['action'] = 'create';

    if (existingProduct) {
      if (params.duplicateMode === 'skip_existing') {
        action = 'skip';
        warnings.push(`SKU "${sku}" already exists and will be skipped.`);
      } else if (params.duplicateMode === 'update_existing') {
        if (!params.canUpdateExisting) {
          action = 'error';
          errors.push('Your role does not allow updating existing products.');
        } else {
          action = 'update';
        }
      } else {
        action = 'error';
        errors.push(`SKU "${sku}" already exists in catalog.`);
      }
    }

    const existingSameNameProduct = nameKey ? existingByName.get(nameKey) : undefined;
    if (existingSameNameProduct && action !== 'skip') {
      if (action === 'create') {
        errors.push(
          `Name already exists: "${existingSameNameProduct.name}" (${existingSameNameProduct.sku}) is already in catalog.`
        );
      } else if (
        action === 'update' &&
        existingSameNameProduct.productId !== existingProduct?.productId
      ) {
        errors.push(
          `Name already exists: "${existingSameNameProduct.name}" belongs to another product (${existingSameNameProduct.sku}).`
        );
      }
    }

    if (errors.length > 0) {
      action = 'error';
    }

    results.push({
      rowNumber,
      raw: rawRecord,
      normalized:
        action === 'error'
          ? null
          : {
              name,
              sku,
              barcode: barcode || undefined,
              categoryName: categoryName || undefined,
              existingCategoryId: matchedCategory?.categoryId,
              brand: brand || undefined,
              itemType,
              canSell,
              trackInventory,
              baseUnit,
              unit,
              units,
              costPriceMinor: toMinorUnits(costPrice),
              sellingPriceMinor: toMinorUnits(sellingPrice),
              wholesalePriceMinor,
              taxCategory: parsedTax.value,
              taxCategoryOverride,
              minimumStock,
              initialStock,
              description: description || undefined,
              imageUrl: safeImageUrl,
              status: parsedStatus.value,
            },
      action,
      existingProductId: existingProduct?.productId,
      warnings,
      errors,
    });
  });

  return results;
}

const TEMPLATE_HEADERS = [
  'Product Name',
  'SKU',
  'Item Type',
  'Can Sell',
  'Track Inventory',
  'Barcode',
  'Category',
  'Brand',
  'Base Unit',
  'Cost Price',
  'Selling Price',
  'Wholesale Price',
  'Pack Unit',
  'Pack Conversion',
  'Pack Selling Price',
  'Pack Barcode',
  'Tax Category',
  'Minimum Stock',
  'Initial Stock',
  'Description',
  'Status',
];

const TEMPLATE_SAMPLE_ROWS = [
  [
    'Bottled Mineral Water 500ml',
    'BEV-WATER-500',
    'sellable',
    'true',
    'true',
    '5449000000996',
    'Beverages',
    'AquaPure',
    'BTL',
    '1.80',
    '3.00',
    '2.75',
    'PACK',
    '6',
    '16.00',
    '5449000000997',
    'standard',
    '24',
    '120',
    '500ml spring water sold by bottle or 6-bottle pack',
    'active',
  ],
  [
    'Granulated Sugar',
    'RAW-SUGAR-KG',
    'raw_material',
    'false',
    'true',
    '',
    'Raw Materials',
    'SweetCane',
    'KG',
    '14.00',
    '0.00',
    '',
    'BAG',
    '50',
    '0.00',
    '',
    'exempt',
    '25',
    '150.5',
    'Bulk granulated sugar in 50kg bags for recipes & production',
    'active',
  ],
  [
    'Shopping Bags Medium',
    'PKG-BAG-MED',
    'consumable',
    'false',
    'true',
    '',
    'Supplies',
    'EcoWrap',
    'PCS',
    '0.45',
    '0.00',
    '',
    'PACK',
    '100',
    '0.00',
    '',
    'exempt',
    '100',
    '500',
    'Internal POS carrier bags (non-sellable)',
    'active',
  ],
  [
    'POS Setup & Calibration',
    'SRV-CALIB-01',
    'service',
    'true',
    'false',
    '',
    'Services',
    '',
    'UNIT',
    '0.00',
    '120.00',
    '',
    '',
    '',
    '',
    '',
    'standard',
    '0',
    '0',
    'Non-physical technical service billed via POS',
    'active',
  ],
];

export function downloadProductImportCsvTemplate(): void {
  downloadCsvFile('product_import_template', TEMPLATE_HEADERS, TEMPLATE_SAMPLE_ROWS);
}

function toExcelStringData(rows: string[][]): SheetData {
  return rows.map((row) =>
    row.map((val) => ({
      type: String,
      value: val,
    }))
  );
}

export async function downloadProductImportXlsxTemplate(): Promise<void> {
  const sheets: WriteSheet<File>[] = [
    {
      sheet: 'Products',
      columns: [
        { width: 28 },
        { width: 16 },
        { width: 14 },
        { width: 10 },
        { width: 14 },
        { width: 16 },
        { width: 16 },
        { width: 14 },
        { width: 10 },
        { width: 12 },
        { width: 13 },
        { width: 15 },
        { width: 12 },
        { width: 16 },
        { width: 16 },
        { width: 16 },
        { width: 14 },
        { width: 14 },
        { width: 13 },
        { width: 38 },
        { width: 10 },
      ],
      data: toExcelStringData([TEMPLATE_HEADERS, ...TEMPLATE_SAMPLE_ROWS]),
    },
    {
      sheet: 'Instructions',
      columns: [{ width: 20 }, { width: 10 }, { width: 72 }],
      data: toExcelStringData([
        ['Field', 'Required', 'Accepted Values & Notes'],
        ['Product Name', 'Yes', '1 to 180 characters'],
        ['SKU', 'Yes', 'Unique code, auto-uppercased, max 64 characters'],
        ['Item Type', 'No', 'sellable, raw_material, consumable, packaging, component, or service (default sellable)'],
        ['Can Sell', 'No', 'true/false override for POS checkout visibility'],
        ['Track Inventory', 'No', 'true/false inventory ledger tracking (false for physical services)'],
        ['Base Unit', 'No', 'Base stock unit code e.g. PCS, BTL, KG, G, LTR, ML, M, TAB (default PCS)'],
        ['Selling Price', 'Conditional', 'Required for sellable items; 0 allowed for raw materials/consumables'],
        ['Cost Price', 'No', 'Non-negative decimal number in base unit (defaults to 0.00)'],
        ['Wholesale Price', 'No', 'Optional non-negative decimal price'],
        ['Pack Unit', 'No', 'Optional secondary selling/purchase unit e.g. PACK, CTN, BOX, BAG'],
        ['Pack Conversion', 'No', 'Base units inside 1 pack unit (e.g. 6, 24, 50)'],
        ['Pack Selling Price', 'No', 'Price for 1 pack unit'],
        ['Pack Barcode', 'No', 'Dedicated barcode that auto-selects this pack unit at POS checkout'],
        ['Barcode', 'No', 'Base unit EAN-13, UPC-A, or Code 128 code (format column as Text)'],
        ['Category', 'No', 'Matches existing category name or creates a new category if enabled'],
        ['Tax Category', 'No', 'standard, exempt, or zero (defaults to standard)'],
        ['Minimum Stock', 'No', 'Reorder threshold in base unit (supports decimals e.g. 2.5 KG)'],
        ['Initial Stock', 'No', 'Opening quantity in base unit added to selected active branch'],
        ['Status', 'No', 'active or archived (defaults to active)'],
      ]),
    },
  ];

  await writeXlsxFile(sheets).toFile('product_import_template.xlsx');
}
