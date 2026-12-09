const LEGACY_BRAND_REGEX = /(?:seller\s*pro|sellar\s*pro|sellar\s*pos)/i;
const LEGACY_BRAND_REPLACE_REGEX = /(?:seller\s*pro|sellar\s*pro|sellar\s*pos)/gi;

export function containsLegacyBrandName(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  return LEGACY_BRAND_REGEX.test(value);
}

export function replaceLegacyBrandName(value: string): string {
  return value.replace(LEGACY_BRAND_REPLACE_REGEX, (match) => {
    if (match === match.toLowerCase()) {
      return 'skymaxpos';
    }
    return 'SkymaxPOS';
  });
}
