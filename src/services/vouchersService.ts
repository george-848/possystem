import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  calculateOrderTotals,
  formatDateTime,
  formatMoney,
  getDateKey,
  resolveProductTaxCategory,
} from '../lib/money';
import {
  normalizeProduct,
  resolveUnitConfigForProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import type {
  Branch,
  BranchInventory,
  GiftCard,
  Organization,
  PriceTier,
  Product,
  PromoCode,
  PromoDiscountType,
  Quotation,
  QuotationItem,
  QuotationStatus,
  TaxCategory,
} from '../types/pos';
import { cleanOptional, makeId, recordAuditLog } from './auditService';
import { evaluatePromoDiscount, type PromoValidationResult } from '../lib/promoMath';

export { evaluatePromoDiscount, type PromoValidationResult };

export async function lookupPromoCode(
  organizationId: string,
  rawCode: string
): Promise<PromoCode | null> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return null;
  const snap = await getDocs(
    query(
      collection(db, 'promoCodes'),
      where('organizationId', '==', organizationId),
      where('code', '==', code)
    )
  );
  if (snap.empty) return null;
  return snap.docs[0].data() as PromoCode;
}

export async function createPromoCode(params: {
  organizationId: string;
  code: string;
  description?: string;
  discountType: PromoDiscountType;
  discountValue: number;
  minSpendMinor?: number;
  maxDiscountMinor?: number;
  maxUses?: number;
  startsAt?: string;
  endsAt?: string;
}): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const normalizedCode = params.code.trim().toUpperCase();
  if (normalizedCode.length < 2) {
    throw new Error('Promo code must be at least 2 characters.');
  }

  const existing = await lookupPromoCode(params.organizationId, normalizedCode);
  if (existing) {
    throw new Error(`Promo code "${normalizedCode}" already exists.`);
  }

  const promoId = makeId('prm');
  const path = `promoCodes/${promoId}`;
  const value = Math.max(1, Math.round(params.discountValue));
  if (params.discountType === 'percentage' && value > 100) {
    throw new Error('Percentage promo discount cannot exceed 100%.');
  }

  try {
    await setDoc(
      doc(db, 'promoCodes', promoId),
      cleanOptional({
        promoId,
        organizationId: params.organizationId,
        code: normalizedCode,
        description: params.description?.trim().slice(0, 200) || undefined,
        discountType: params.discountType,
        discountValue: value,
        minSpendMinor:
          params.minSpendMinor !== undefined && params.minSpendMinor > 0
            ? Math.round(params.minSpendMinor)
            : undefined,
        maxDiscountMinor:
          params.maxDiscountMinor !== undefined && params.maxDiscountMinor > 0
            ? Math.round(params.maxDiscountMinor)
            : undefined,
        maxUses:
          params.maxUses !== undefined && params.maxUses > 0
            ? Math.round(params.maxUses)
            : undefined,
        usedCount: 0,
        startsAt: params.startsAt?.trim() || undefined,
        endsAt: params.endsAt?.trim() || undefined,
        status: 'active',
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'promo.create',
      resourceType: 'promoCode',
      resourceId: promoId,
      details: `Created promo code ${normalizedCode} (${params.discountType}: ${value})`,
    });

    return promoId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function togglePromoCodeStatus(params: {
  promoId: string;
  organizationId: string;
  status: 'active' | 'inactive';
}): Promise<void> {
  const path = `promoCodes/${params.promoId}`;
  try {
    await updateDoc(doc(db, 'promoCodes', params.promoId), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'promo.status',
      resourceType: 'promoCode',
      resourceId: params.promoId,
      details: `Updated promo status to ${params.status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInactivePromoCode(params: {
  promoId: string;
  organizationId: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `promoCodes/${params.promoId}`;

  const promoRef = doc(db, 'promoCodes', params.promoId);
  const promoSnap = await getDoc(promoRef);
  if (!promoSnap.exists()) {
    throw new Error('Promo code not found.');
  }
  const promo = promoSnap.data() as PromoCode;
  if (promo.organizationId !== params.organizationId) {
    throw new Error('Promo code does not belong to the active organization.');
  }
  if (promo.status !== 'inactive') {
    throw new Error('Deactivate this promo code before permanently deleting it.');
  }

  try {
    await deleteDoc(promoRef);
    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'promo.delete',
      resourceType: 'promoCode',
      resourceId: params.promoId,
      details: `Permanently deleted inactive promo code ${promo.code}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// GIFT CARDS
// ============================================================================
export function generateGiftCardCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = (len: number) =>
    Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `GC-${seg(4)}-${seg(4)}`;
}

export async function lookupGiftCard(
  organizationId: string,
  rawCode: string
): Promise<GiftCard | null> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return null;
  const snap = await getDocs(
    query(
      collection(db, 'giftCards'),
      where('organizationId', '==', organizationId),
      where('code', '==', code)
    )
  );
  if (snap.empty) return null;
  return snap.docs[0].data() as GiftCard;
}

export async function issueGiftCard(params: {
  organizationId: string;
  branchId?: string;
  code?: string;
  initialBalanceMinor: number;
  issuedToCustomerId?: string;
  issuedToCustomerName?: string;
  expiryDate?: string;
  notes?: string;
}): Promise<{ giftCardId: string; code: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const balance = Math.max(0, Math.round(params.initialBalanceMinor));
  if (balance <= 0) throw new Error('Initial gift card balance must be greater than zero.');

  const code = (params.code?.trim() || generateGiftCardCode()).toUpperCase();
  if (code.length < 4) throw new Error('Gift card code must be at least 4 characters.');
  const existing = await lookupGiftCard(params.organizationId, code);
  if (existing) {
    throw new Error(`Gift card code "${code}" already exists.`);
  }

  const giftCardId = makeId('gc');
  const path = `giftCards/${giftCardId}`;
  try {
    await setDoc(
      doc(db, 'giftCards', giftCardId),
      cleanOptional({
        giftCardId,
        organizationId: params.organizationId,
        branchId: params.branchId || undefined,
        code,
        initialBalanceMinor: balance,
        currentBalanceMinor: balance,
        issuedToCustomerId: params.issuedToCustomerId || undefined,
        issuedToCustomerName: params.issuedToCustomerName?.trim().slice(0, 160) || undefined,
        expiryDate: params.expiryDate?.trim() || undefined,
        notes: params.notes?.trim().slice(0, 300) || undefined,
        status: 'active',
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'giftCard.issue',
      resourceType: 'giftCard',
      resourceId: giftCardId,
      details: `Issued gift card ${code} (${balance} minor)`,
    });

    return { giftCardId, code };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function topUpGiftCard(params: {
  giftCardId: string;
  organizationId: string;
  amountMinor: number;
}): Promise<number> {
  const addMinor = Math.max(0, Math.round(params.amountMinor));
  if (addMinor <= 0) throw new Error('Top-up amount must be greater than zero.');
  const path = `giftCards/${params.giftCardId}`;

  try {
    let nextBalance = 0;
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'giftCards', params.giftCardId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Gift card not found.');
      const gc = snap.data() as GiftCard;
      if (gc.status === 'disabled') {
        throw new Error('Re-enable disabled gift card before adding funds.');
      }
      nextBalance = Math.max(0, Math.round(gc.currentBalanceMinor || 0)) + addMinor;
      tx.update(ref, {
        currentBalanceMinor: nextBalance,
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'giftCard.topup',
      resourceType: 'giftCard',
      resourceId: params.giftCardId,
      details: `Topped up gift card ${params.giftCardId} by ${addMinor} minor`,
    });

    return nextBalance;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateGiftCardStatus(params: {
  giftCardId: string;
  organizationId: string;
  status: 'active' | 'disabled';
}): Promise<void> {
  const path = `giftCards/${params.giftCardId}`;
  try {
    await updateDoc(doc(db, 'giftCards', params.giftCardId), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'giftCard.status',
      resourceType: 'giftCard',
      resourceId: params.giftCardId,
      details: `Updated gift card ${params.giftCardId} status -> ${params.status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteArchivedGiftCard(params: {
  giftCardId: string;
  organizationId: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `giftCards/${params.giftCardId}`;

  const gcRef = doc(db, 'giftCards', params.giftCardId);
  const gcSnap = await getDoc(gcRef);
  if (!gcSnap.exists()) {
    throw new Error('Gift card not found.');
  }
  const gc = gcSnap.data() as GiftCard;
  if (gc.organizationId !== params.organizationId) {
    throw new Error('Gift card does not belong to the active organization.');
  }
  if (!['disabled', 'expired', 'depleted'].includes(gc.status)) {
    throw new Error('Disable this gift card before permanently deleting it.');
  }

  try {
    await deleteDoc(gcRef);
    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'giftCard.delete',
      resourceType: 'giftCard',
      resourceId: params.giftCardId,
      details: `Permanently deleted ${gc.status} gift card ${gc.code}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// QUOTATIONS & PROFORMA INVOICES
// ============================================================================
export async function createQuotation(params: {
  organization: Organization;
  branchId: string;
  taxIncludedInPrice?: boolean;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  priceTier?: PriceTier;
  validUntil: string;
  orderDiscountMinor?: number;
  notes?: string;
  products: Product[];
  branchInventory: BranchInventory[];
  items: Array<{
    productId: string;
    unitCode?: string;
    quantity: number;
    discountMinor?: number;
  }>;
}): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  if (params.items.length === 0) throw new Error('Add at least one line item to the quote.');

  const priceTier: PriceTier = params.priceTier === 'wholesale' ? 'wholesale' : 'retail';
  const defaultTaxCategory: TaxCategory =
    params.organization.defaultTaxCategory === 'exempt' ||
    params.organization.defaultTaxCategory === 'zero'
      ? params.organization.defaultTaxCategory
      : 'standard';
  const prodById = new Map(params.products.map((p) => [p.productId, p]));
  const invByProductId = new Map(
    params.branchInventory
      .filter((i) => i.branchId === params.branchId)
      .map((i) => [i.productId, i])
  );

  const builtItems: QuotationItem[] = [];
  const calcLines: Array<{
    unitPriceMinor: number;
    costPriceMinor: number;
    quantity: number;
    discountMinor: number;
    taxCategory: TaxCategory;
  }> = [];

  for (const line of params.items) {
    const prod = prodById.get(line.productId);
    if (!prod) continue;
    const norm = normalizeProduct(prod);
    const inv = invByProductId.get(prod.productId) || null;
    const uom = resolveUnitConfigForProduct(prod, line.unitCode, params.branchId, inv);
    const retailPrice = uom.sellingPriceMinor;
    const wholesaleCand = Number(uom.wholesalePriceMinor || 0);
    const wholesaleProd = uom.conversionFactor === 1 ? Number(prod.wholesalePriceMinor || 0) : 0;
    const unitPriceMinor =
      priceTier === 'wholesale' && (wholesaleCand > 0 || wholesaleProd > 0)
        ? wholesaleCand > 0
          ? wholesaleCand
          : wholesaleProd
        : retailPrice;
    const baseCost = Number(inv?.costPriceMinor ?? prod.costPriceMinor ?? 0);
    const qty = roundStockQty(Math.max(0.01, line.quantity));
    const discountMinor = Math.max(0, Math.round(line.discountMinor || 0));
    const taxCategory = resolveProductTaxCategory(prod, defaultTaxCategory);
    const lineGross = Math.round(qty * unitPriceMinor);
    const lineTotalMinor = Math.max(0, lineGross - discountMinor);

    builtItems.push(
      cleanOptional({
        productId: prod.productId,
        productName: prod.name,
        sku: prod.sku,
        unitCode: uom.unitCode || norm.baseUnit,
        unitName: uom.unitName,
        conversionFactor: uom.conversionFactor,
        quantity: qty,
        unitPriceMinor,
        discountMinor,
        lineTotalMinor,
        taxCategory,
      }) as QuotationItem
    );

    calcLines.push({
      unitPriceMinor,
      costPriceMinor: Math.round(baseCost * uom.conversionFactor),
      quantity: qty,
      discountMinor,
      taxCategory,
    });
  }

  if (builtItems.length === 0) {
    throw new Error('Select at least one valid product.');
  }

  const orderTotals = calculateOrderTotals(
    calcLines,
    Math.max(0, Math.round(params.orderDiscountMinor || 0)),
    Number(params.organization.defaultTaxRateBps || 0),
    Boolean(params.taxIncludedInPrice)
  );

  const quotationId = makeId('qt');
  const quoteNumber = `QT-${getDateKey().replace(/-/g, '')}-${quotationId.slice(-5).toUpperCase()}`;
  const path = `quotations/${quotationId}`;

  try {
    await setDoc(
      doc(db, 'quotations', quotationId),
      cleanOptional({
        quotationId,
        quoteNumber,
        organizationId: params.organization.organizationId,
        branchId: params.branchId,
        customerId: params.customerId || undefined,
        customerName: params.customerName.trim().slice(0, 160),
        customerPhone: params.customerPhone?.trim().slice(0, 40) || undefined,
        customerEmail: params.customerEmail?.trim().slice(0, 160) || undefined,
        priceTier,
        validUntil: params.validUntil,
        items: builtItems,
        subtotalMinor: orderTotals.subtotalMinor,
        discountMinor: orderTotals.discountMinor,
        taxMinor: orderTotals.taxMinor,
        totalMinor: orderTotals.totalMinor,
        notes: params.notes?.trim().slice(0, 500) || undefined,
        status: 'draft',
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    void recordAuditLog({
      organizationId: params.organization.organizationId,
      branchId: params.branchId,
      action: 'quotation.create',
      resourceType: 'quotation',
      resourceId: quotationId,
      details: `Created quotation ${quoteNumber} for ${params.customerName} (${orderTotals.totalMinor} minor)`,
    });

    return quotationId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateQuotationStatus(params: {
  quotationId: string;
  organizationId: string;
  branchId: string;
  status: QuotationStatus;
}): Promise<void> {
  const path = `quotations/${params.quotationId}`;
  try {
    await updateDoc(doc(db, 'quotations', params.quotationId), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'quotation.status',
      resourceType: 'quotation',
      resourceId: params.quotationId,
      details: `Updated quotation ${params.quotationId} -> ${params.status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function downloadQuotationPdf(params: {
  organization: Organization;
  branch?: Branch | null;
  quotation: Quotation;
}): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const { organization, branch, quotation } = params;
  const sym = organization.currencySymbol || 'GH₵';
  const docPdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  const pageW = docPdf.internal.pageSize.getWidth();
  const margin = 44;
  let y = 48;

  const logoSrc = organization.logoUrl?.trim();
  const isDataLogo =
    typeof logoSrc === 'string' && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(logoSrc);
  const dataLogoFmt =
    logoSrc && /image\/(jpeg|jpg)/i.test(logoSrc)
      ? 'JPEG'
      : logoSrc && /image\/webp/i.test(logoSrc)
        ? 'WEBP'
        : 'PNG';

  if (isDataLogo && logoSrc) {
    try {
      docPdf.addImage(logoSrc, dataLogoFmt, margin, y - 8, 42, 42);
    } catch {
      // Ignore logo decode issue
    }
  }

  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(18);
  docPdf.text('PROFORMA INVOICE / QUOTATION', pageW - margin, y + 6, { align: 'right' });

  docPdf.setFontSize(13);
  docPdf.text(organization.businessName, isDataLogo ? margin + 52 : margin, y + 4);
  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(9.5);
  if (branch) {
    docPdf.text(
      `${branch.branchName} (${branch.branchCode})${branch.contactNumber ? ` · Tel: ${branch.contactNumber}` : ''}`,
      isDataLogo ? margin + 52 : margin,
      y + 19
    );
    if (branch.address) {
      docPdf.text(branch.address, isDataLogo ? margin + 52 : margin, y + 32);
    }
  }

  y += 58;
  docPdf.setDrawColor(203, 213, 225);
  docPdf.line(margin, y, pageW - margin, y);
  y += 20;

  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(10);
  docPdf.text('Bill / Quote To:', margin, y);
  docPdf.text(`Quote No: ${quotation.quoteNumber}`, pageW - margin, y, { align: 'right' });
  y += 15;

  docPdf.setFont('helvetica', 'normal');
  docPdf.text(quotation.customerName, margin, y);
  docPdf.text(`Issued: ${formatDateTime(quotation.createdAt)}`, pageW - margin, y, {
    align: 'right',
  });
  y += 14;
  if (quotation.customerPhone || quotation.customerEmail) {
    docPdf.text(
      [quotation.customerPhone, quotation.customerEmail].filter(Boolean).join(' · '),
      margin,
      y
    );
  }
  docPdf.text(`Valid Until: ${quotation.validUntil}`, pageW - margin, y, { align: 'right' });
  y += 14;
  if (quotation.priceTier === 'wholesale') {
    docPdf.text('Pricing Tier: WHOLESALE', margin, y);
  }
  docPdf.text(`Status: ${quotation.status.toUpperCase()}`, pageW - margin, y, { align: 'right' });
  y += 22;

  // Table header
  docPdf.setFillColor(241, 245, 249);
  docPdf.rect(margin, y, pageW - margin * 2, 24, 'F');
  docPdf.setFont('helvetica', 'bold');
  docPdf.text('Item', margin + 8, y + 16);
  docPdf.text('Unit', pageW - 235, y + 16);
  docPdf.text('Qty', pageW - 180, y + 16, { align: 'right' });
  docPdf.text('Unit Price', pageW - 110, y + 16, { align: 'right' });
  docPdf.text('Total', pageW - margin - 8, y + 16, { align: 'right' });
  y += 32;

  docPdf.setFont('helvetica', 'normal');
  for (const item of quotation.items) {
    if (y > 740) {
      docPdf.addPage();
      y = 48;
    }
    docPdf.text(`${item.productName}${item.sku ? ` (${item.sku})` : ''}`.slice(0, 44), margin + 8, y);
    docPdf.text(item.unitCode || 'PCS', pageW - 235, y);
    docPdf.text(String(item.quantity), pageW - 180, y, { align: 'right' });
    docPdf.text(formatMoney(item.unitPriceMinor, sym), pageW - 110, y, { align: 'right' });
    docPdf.text(formatMoney(item.lineTotalMinor, sym), pageW - margin - 8, y, { align: 'right' });
    y += 18;
  }

  y += 8;
  docPdf.line(margin, y, pageW - margin, y);
  y += 20;

  docPdf.text('Subtotal:', pageW - 190, y);
  docPdf.text(formatMoney(quotation.subtotalMinor, sym), pageW - margin - 8, y, { align: 'right' });
  y += 15;
  if (quotation.discountMinor > 0) {
    docPdf.text('Discount:', pageW - 190, y);
    docPdf.text(`-${formatMoney(quotation.discountMinor, sym)}`, pageW - margin - 8, y, {
      align: 'right',
    });
    y += 15;
  }
  docPdf.text(`Tax (${organization.taxLabel || 'VAT'}):`, pageW - 190, y);
  docPdf.text(formatMoney(quotation.taxMinor, sym), pageW - margin - 8, y, { align: 'right' });
  y += 18;

  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(12);
  docPdf.text('TOTAL:', pageW - 190, y);
  docPdf.text(formatMoney(quotation.totalMinor, sym), pageW - margin - 8, y, { align: 'right' });
  y += 26;

  if (quotation.notes) {
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(9.5);
    const wrapped = docPdf.splitTextToSize(`Notes: ${quotation.notes}`, pageW - margin * 2);
    docPdf.text(wrapped, margin, y);
  }

  docPdf.save(`${quotation.quoteNumber}-Proforma.pdf`);
}
