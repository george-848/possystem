import { getDateKey } from './money';
import type { PromoCode } from '../types/pos';

export interface PromoValidationResult {
  valid: boolean;
  reason?: string;
  discountMinor: number;
  promo?: PromoCode;
}

export function evaluatePromoDiscount(params: {
  promo: PromoCode;
  subtotalMinor: number;
  dateKey?: string;
}): PromoValidationResult {
  const { promo, subtotalMinor } = params;
  const today = params.dateKey || getDateKey();

  if (promo.status !== 'active') {
    return { valid: false, reason: 'This promo code is inactive.', discountMinor: 0, promo };
  }
  if (promo.startsAt && today < promo.startsAt) {
    return {
      valid: false,
      reason: `Promo code starts on ${promo.startsAt}.`,
      discountMinor: 0,
      promo,
    };
  }
  if (promo.endsAt && today > promo.endsAt) {
    return {
      valid: false,
      reason: `Promo code expired on ${promo.endsAt}.`,
      discountMinor: 0,
      promo,
    };
  }
  if (promo.maxUses !== undefined && promo.usedCount >= promo.maxUses) {
    return {
      valid: false,
      reason: 'Promo code redemption limit has been reached.',
      discountMinor: 0,
      promo,
    };
  }
  if (promo.minSpendMinor !== undefined && subtotalMinor < promo.minSpendMinor) {
    return {
      valid: false,
      reason: `Minimum spend of ${promo.minSpendMinor} minor units required.`,
      discountMinor: 0,
      promo,
    };
  }

  let discountMinor = 0;
  if (promo.discountType === 'percentage') {
    discountMinor = Math.round((subtotalMinor * promo.discountValue) / 100);
    if (promo.maxDiscountMinor !== undefined && promo.maxDiscountMinor > 0) {
      discountMinor = Math.min(discountMinor, promo.maxDiscountMinor);
    }
  } else {
    discountMinor = Math.min(subtotalMinor, Math.max(0, Math.round(promo.discountValue)));
  }

  return {
    valid: true,
    discountMinor: Math.max(0, Math.min(subtotalMinor, discountMinor)),
    promo,
  };
}
