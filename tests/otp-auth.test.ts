import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import vercelApiApp from '../server/vercelEntry.ts';
import {
  buildGoogleOtpEmail,
  buildLoginOtpEmail,
  buildPasswordResetOtpEmail,
  escapeHtml,
  isEmailProviderConfigured,
  resolveConfiguredFromAddress,
} from '../server/lib/mailer.ts';
import {
  clearOtpChallenge,
  createTrustProof,
  generateSixDigitOtp,
  grantTrustedDevice,
  hashOtpCode,
  isTrustedDeviceActive,
  issueOtpChallenge,
  maskEmailAddress,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  TRUSTED_DEVICE_TTL_MS,
  verifyOtpChallenge,
  verifyOtpHash,
  verifyTrustProof,
} from '../server/lib/otpService.ts';

async function runTests() {
  // 1. OTP format & timing-safe HMAC verification
  const code = generateSixDigitOtp();
  assert.match(code, /^\d{6}$/, 'OTP must be a 6-digit string');
  const hash = hashOtpCode(code, 'salt_123');
  assert.notEqual(hash, code, 'Stored OTP hash must not equal plaintext code');
  assert.equal(verifyOtpHash(code, 'salt_123', hash), true);
  assert.equal(verifyOtpHash('000000', 'salt_123', hash), false);
  assert.equal(verifyOtpHash(code, 'other_salt', hash), false);

  // 2. Cooldown enforcement, verification & single-use replay rejection
  const t0 = 1_700_000_000_000;
  const uid = `test_uid_${Date.now()}`;
  const issued = await issueOtpChallenge({
    scope: 'google_auth',
    subjectKey: uid,
    email: 'cashier@example.com',
    nowMs: t0,
  });
  assert.equal(issued.allowed, true);
  if (!issued.allowed) throw new Error('Expected OTP issue to succeed');

  const tooSoon = await issueOtpChallenge({
    scope: 'google_auth',
    subjectKey: uid,
    email: 'cashier@example.com',
    nowMs: t0 + 10_000,
  });
  assert.equal(tooSoon.allowed, false, 'Immediate resend should hit cooldown');
  if (tooSoon.allowed) throw new Error('Expected cooldown rejection');
  assert.ok(tooSoon.retryAfterSeconds >= 49);

  // Clear challenge simulates email delivery failure cleanup
  await clearOtpChallenge('google_auth', uid);
  const afterClear = await issueOtpChallenge({
    scope: 'google_auth',
    subjectKey: uid,
    email: 'cashier@example.com',
    nowMs: t0 + 11_000,
  });
  assert.equal(afterClear.allowed, true, 'Cleared challenge allows immediate retry');
  if (!afterClear.allowed) throw new Error('Expected OTP reissue after clear');

  // Wrong code reduces remaining attempts & locks after 5 attempts
  for (let i = 1; i <= OTP_MAX_ATTEMPTS; i++) {
    const wrong = await verifyOtpChallenge({
      scope: 'google_auth',
      subjectKey: uid,
      code: '999999',
      challengeToken: afterClear.challengeToken,
      nowMs: t0 + 15_000 + i,
    });
    assert.equal(wrong.ok, false);
    if (wrong.ok) throw new Error('Wrong code must fail');
    assert.equal(wrong.attemptsRemaining, OTP_MAX_ATTEMPTS - i);
  }

  const lockedOut = await verifyOtpChallenge({
    scope: 'google_auth',
    subjectKey: uid,
    code: afterClear.code,
    challengeToken: afterClear.challengeToken,
    nowMs: t0 + 25_000,
  });
  assert.equal(lockedOut.ok, false);
  if (!lockedOut.ok) {
    assert.equal(lockedOut.code, 'too_many_attempts');
  }

  // Expiry enforcement
  const expiredIssued = await issueOtpChallenge({
    scope: 'password_reset',
    subjectKey: 'reset@example.com',
    email: 'reset@example.com',
    nowMs: t0 + OTP_RESEND_COOLDOWN_MS + 1000,
  });
  assert.equal(expiredIssued.allowed, true);
  if (!expiredIssued.allowed) throw new Error('Expected reset OTP issue');

  const afterExpiry = await verifyOtpChallenge({
    scope: 'password_reset',
    subjectKey: 'reset@example.com',
    code: expiredIssued.code,
    challengeToken: expiredIssued.challengeToken,
    nowMs: t0 + OTP_RESEND_COOLDOWN_MS + OTP_TTL_MS + 2000,
  });
  assert.equal(afterExpiry.ok, false);
  if (!afterExpiry.ok) {
    assert.equal(afterExpiry.code, 'challenge_expired');
  }

  // Valid password reset verification + replay protection
  const validReset = await issueOtpChallenge({
    scope: 'password_reset',
    subjectKey: 'valid-reset@example.com',
    email: 'valid-reset@example.com',
    nowMs: t0,
  });
  assert.equal(validReset.allowed, true);
  if (!validReset.allowed) throw new Error('Expected reset OTP issue');

  const firstVerify = await verifyOtpChallenge({
    scope: 'password_reset',
    subjectKey: 'valid-reset@example.com',
    code: validReset.code,
    challengeToken: validReset.challengeToken,
    nowMs: t0 + 5_000,
  });
  assert.equal(firstVerify.ok, true);

  const replayVerify = await verifyOtpChallenge({
    scope: 'password_reset',
    subjectKey: 'valid-reset@example.com',
    code: validReset.code,
    challengeToken: validReset.challengeToken,
    nowMs: t0 + 6_000,
  });
  assert.equal(replayVerify.ok, false, 'Consumed OTP code/token must not replay');

  // 2b. Email/Password Admin & Owner OTP scope issuance, verification & replay protection
  const emailAuthUid = `email_owner_${Date.now()}`;
  const emailOtpIssued = await issueOtpChallenge({
    scope: 'email_auth',
    subjectKey: emailAuthUid,
    email: 'owner@company.com',
    nowMs: t0,
  });
  assert.equal(emailOtpIssued.allowed, true);
  if (!emailOtpIssued.allowed) throw new Error('Expected email_auth OTP issue to succeed');

  const emailOtpVerify = await verifyOtpChallenge({
    scope: 'email_auth',
    subjectKey: emailAuthUid,
    code: emailOtpIssued.code,
    challengeToken: emailOtpIssued.challengeToken,
    nowMs: t0 + 5_000,
  });
  assert.equal(emailOtpVerify.ok, true);

  const emailOtpReplay = await verifyOtpChallenge({
    scope: 'email_auth',
    subjectKey: emailAuthUid,
    code: emailOtpIssued.code,
    challengeToken: emailOtpIssued.challengeToken,
    nowMs: t0 + 6_000,
  });
  assert.equal(emailOtpReplay.ok, false, 'Consumed email_auth OTP must not replay');

  // 3. 3-day trusted device proof & TTL checks
  assert.equal(TRUSTED_DEVICE_TTL_MS, 3 * 24 * 60 * 60 * 1000);
  const deviceId = 'dev_test_station_01';
  const trustGrant = await grantTrustedDevice({
    uid: 'user_google_1',
    deviceId,
    nowMs: t0,
  });
  assert.equal(trustGrant.trustedUntil, t0 + TRUSTED_DEVICE_TTL_MS);

  const verifiedNow = verifyTrustProof(trustGrant.trustProof, 'user_google_1', deviceId, t0 + 1000);
  assert.equal(verifiedNow.valid, true);

  const verifiedDay2 = verifyTrustProof(
    trustGrant.trustProof,
    'user_google_1',
    deviceId,
    t0 + 2 * 24 * 60 * 60 * 1000
  );
  assert.equal(verifiedDay2.valid, true);

  const expiredDay3 = verifyTrustProof(
    trustGrant.trustProof,
    'user_google_1',
    deviceId,
    t0 + TRUSTED_DEVICE_TTL_MS + 1
  );
  assert.equal(expiredDay3.valid, false, 'Trusted device proof must expire after 3 days');

  const wrongUser = verifyTrustProof(trustGrant.trustProof, 'other_user', deviceId, t0 + 1000);
  assert.equal(wrongUser.valid, false, 'Trust proof must not validate for another user');

  const wrongDevice = verifyTrustProof(trustGrant.trustProof, 'user_google_1', 'other_device', t0 + 1000);
  assert.equal(wrongDevice.valid, false, 'Trust proof must not validate for another device');

  const activeCheck = await isTrustedDeviceActive({
    uid: 'user_google_1',
    deviceId,
    trustProof: trustGrant.trustProof,
    nowMs: t0 + 60_000,
  });
  assert.equal(activeCheck.trusted, true);

  const expiredCheck = await isTrustedDeviceActive({
    uid: 'user_google_1',
    deviceId,
    trustProof: trustGrant.trustProof,
    nowMs: t0 + TRUSTED_DEVICE_TTL_MS + 500,
  });
  assert.equal(expiredCheck.trusted, false);

  // Proof-only verification still works on stateless/restarted servers
  const standaloneProof = createTrustProof({
    uid: 'stateless_uid',
    deviceId: 'dev_stateless_123',
    issuedAtMs: t0,
  });
  const statelessActive = await isTrustedDeviceActive({
    uid: 'stateless_uid',
    deviceId: 'dev_stateless_123',
    trustProof: standaloneProof.token,
    nowMs: t0 + 1000,
  });
  assert.equal(statelessActive.trusted, true);

  // 4. Email provider configuration & HTML escaping checks
  const prevSmtpUser = process.env.SMTP_USER;
  const prevSmtpPass = process.env.SMTP_PASS;
  const prevResend = process.env.RESEND_API_KEY;
  try {
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.RESEND_API_KEY;
    assert.equal(isEmailProviderConfigured(), false);

    process.env.SMTP_USER = 'owner@gmail.com';
    process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
    assert.equal(isEmailProviderConfigured(), true);
  } finally {
    if (prevSmtpUser === undefined) delete process.env.SMTP_USER;
    else process.env.SMTP_USER = prevSmtpUser;
    if (prevSmtpPass === undefined) delete process.env.SMTP_PASS;
    else process.env.SMTP_PASS = prevSmtpPass;
    if (prevResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResend;
  }

  assert.equal(maskEmailAddress('kwame.mensah@gmail.com'), 'kw***h@gmail.com');
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');

  const googleEmail = buildGoogleOtpEmail({
    recipientEmail: 'user+<tag>@gmail.com',
    code: '482910',
    expiresInMinutes: 10,
    purpose: 'signin',
  });
  assert.ok(googleEmail.subject.includes('482910'));
  assert.ok(!/^\d{6}\b/.test(googleEmail.subject), 'Subject should not start with a raw 6-digit OTP code');
  assert.ok(googleEmail.html.includes('user+&lt;tag&gt;@gmail.com'));
  assert.ok(googleEmail.html.includes('3 days'));
  assert.ok(!/important/i.test(googleEmail.subject));
  assert.ok(!/important/i.test(googleEmail.html));
  assert.ok(!/important/i.test(googleEmail.text));
  assert.ok(!/display\s*:\s*none/i.test(googleEmail.html));
  assert.ok(!/imgur\.com/i.test(googleEmail.html), 'OTP emails must not hotlink Imgur images');

  const resetEmail = buildPasswordResetOtpEmail({
    recipientEmail: 'staff@company.com',
    code: '739104',
    expiresInMinutes: 10,
  });
  assert.ok(resetEmail.subject.includes('739104'));
  assert.ok(!/^\d{6}\b/.test(resetEmail.subject), 'Reset subject should not start with a raw 6-digit OTP code');
  assert.ok(resetEmail.html.includes('staff@company.com'));
  assert.ok(!/important/i.test(resetEmail.subject));
  assert.ok(!/display\s*:\s*none/i.test(resetEmail.html));
  assert.ok(!/imgur\.com/i.test(resetEmail.html), 'Reset emails must not hotlink Imgur images');

  // Verify Gmail SMTP protects against mismatched EMAIL_FROM while custom-domain SMTP honors EMAIL_FROM
  const gmailResolved = resolveConfiguredFromAddress({
    smtpHost: 'smtp.gmail.com',
    smtpUser: 'owner@gmail.com',
    emailFrom: 'SkymaxPOS <noreply@otherdomain.com>',
  });
  assert.equal(gmailResolved.address, 'owner@gmail.com');
  assert.equal(gmailResolved.displayName, 'SkymaxPOS');

  const customSmtpResolved = resolveConfiguredFromAddress({
    smtpHost: 'smtp-relay.brevo.com',
    smtpUser: '7a8b9c@smtp-brevo.com',
    emailFrom: 'SkymaxPOS <noreply@skymaxpos.com>',
  });
  assert.equal(customSmtpResolved.address, 'noreply@skymaxpos.com');
  assert.equal(customSmtpResolved.displayName, 'SkymaxPOS');

  const ownerEmailSignIn = buildLoginOtpEmail({
    recipientEmail: 'admin@company.com',
    code: '615290',
    expiresInMinutes: 10,
    purpose: 'signin',
    provider: 'email',
  });
  assert.ok(ownerEmailSignIn.subject.includes('615290'));
  assert.ok(ownerEmailSignIn.html.includes('admin/owner sign-in'));
  assert.ok(!/google/i.test(ownerEmailSignIn.text));

  const ownerEmailSignUp = buildLoginOtpEmail({
    recipientEmail: 'founder@company.com',
    code: '908172',
    expiresInMinutes: 10,
    purpose: 'signup',
    provider: 'email',
  });
  assert.ok(ownerEmailSignUp.html.includes('owner account registration'));

  // 5. Vercel / Express API handler route resolution checks (must never 404)
  const srv = http.createServer(vercelApiApp);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  try {
    const port = (srv.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { status: string };
    assert.equal(healthJson.status, 'ok');

    const statusRes = await fetch(`${baseUrl}/api/auth/google-otp/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev_test_station_01', accountKind: 'owner_admin' }),
    });
    assert.equal(statusRes.status, 401, 'Protected Google OTP status endpoint must return 401 without token, not 404');

    const loginOtpStatusRes = await fetch(`${baseUrl}/api/auth/login-otp/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev_test_station_01', accountKind: 'signup' }),
    });
    assert.equal(loginOtpStatusRes.status, 401, 'Protected login-otp status endpoint must return 401 without token, not 404');

    const resetRes = await fetch(`${baseUrl}/api/auth/password-reset/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    });
    assert.equal(resetRes.status, 400, 'Password reset OTP route must validate payload and return 400, not 404');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  // 6. Auth error messages never expose Firebase or Firestore branding
  const { formatAuthErrorMessage } = await import('../src/lib/authErrors.ts');
  const mappedDomainErr = formatAuthErrorMessage(
    { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
    'Fallback'
  );
  assert.equal(/firebase|firestore/i.test(mappedDomainErr), false);

  const sanitizedUnknownErr = formatAuthErrorMessage(
    new Error('Firebase: Custom failure in Firestore backend (auth/internal-error).'),
    'Fallback'
  );
  assert.equal(/firebase|firestore/i.test(sanitizedUnknownErr), false);

  console.log('All OTP auth & 3-day trusted device tests passed.');
}

void runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
