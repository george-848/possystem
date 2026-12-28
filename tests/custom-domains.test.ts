import assert from 'assert';
import {
  getVerificationRecordHost,
  isReservedPlatformHost,
  isValidCustomDomain,
  normalizeCustomDomain,
  sanitizeHexColor,
  sanitizePublicLogoUrl,
} from '../src/lib/customDomains.ts';

// 1. Normalization strips schemes, paths, queries, fragments, ports, trailing dots, and casing
assert.strictEqual(
  normalizeCustomDomain('  HTTPS://POS.Retailer.COM:8443/login?foo=bar#top. '),
  'pos.retailer.com'
);
assert.strictEqual(normalizeCustomDomain('http://shop.example.org/'), 'shop.example.org');
assert.strictEqual(normalizeCustomDomain('   '), '');
assert.strictEqual(normalizeCustomDomain('user:pass@pos.example.com/a'), 'pos.example.com');

// 2. Reserved platform hosts and IP literals are blocked
assert.strictEqual(isReservedPlatformHost('localhost'), true);
assert.strictEqual(isReservedPlatformHost('127.0.0.1'), true);
assert.strictEqual(isReservedPlatformHost('app.run.app'), true);
assert.strictEqual(isReservedPlatformHost('demo.vercel.app'), true);
assert.strictEqual(isReservedPlatformHost('mysite.web.app'), true);
assert.strictEqual(isReservedPlatformHost('mysite.firebaseapp.com'), true);
assert.strictEqual(isReservedPlatformHost('pos.retailer.com'), false);

// 3. FQDN validation accepts legitimate domains and rejects unsafe/malformed values
assert.strictEqual(isValidCustomDomain('pos.retailer.com'), true);
assert.strictEqual(isValidCustomDomain('store.sub.acme-group.co.uk'), true);
assert.strictEqual(isValidCustomDomain('localhost'), false);
assert.strictEqual(isValidCustomDomain('192.168.1.10'), false);
assert.strictEqual(isValidCustomDomain('intranet'), false);
assert.strictEqual(isValidCustomDomain('-bad.example.com'), false);
assert.strictEqual(isValidCustomDomain('bad-.example.com'), false);
assert.strictEqual(isValidCustomDomain('my-app.run.app'), false);
assert.strictEqual(isValidCustomDomain('evil.com.vercel.app'), false);

// 4. Verification TXT host formatting
assert.strictEqual(
  getVerificationRecordHost('HTTPS://POS.Retailer.COM/'),
  '_skymaxpos-verify.pos.retailer.com'
);

// 5. Public logo URL sanitizer allows only clean https:// URLs
assert.strictEqual(
  sanitizePublicLogoUrl('https://cdn.retailer.com/logo.png'),
  'https://cdn.retailer.com/logo.png'
);
assert.strictEqual(sanitizePublicLogoUrl('http://cdn.retailer.com/logo.png'), undefined);
assert.strictEqual(sanitizePublicLogoUrl('javascript:alert(1)'), undefined);
assert.strictEqual(sanitizePublicLogoUrl('data:image/svg+xml,<svg/>'), undefined);
assert.strictEqual(sanitizePublicLogoUrl('https://user:pass@cdn.retailer.com/logo.png'), undefined);
assert.strictEqual(sanitizePublicLogoUrl('https://127.0.0.1/logo.png'), undefined);
assert.strictEqual(sanitizePublicLogoUrl('https://localhost/logo.png'), undefined);

// 6. Hex color sanitizer accepts strictly #RRGGBB
assert.strictEqual(sanitizeHexColor('#2563eb'), '#2563EB');
assert.strictEqual(sanitizeHexColor('#0F1F38'), '#0F1F38');
assert.strictEqual(sanitizeHexColor('red'), undefined);
assert.strictEqual(sanitizeHexColor('#fff'), undefined);
assert.strictEqual(sanitizeHexColor('url(javascript:alert(1))'), undefined);

console.log('ALL CUSTOM DOMAIN SECURITY & VALIDATION TESTS PASSED');
