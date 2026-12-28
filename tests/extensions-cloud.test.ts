import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertSafeOutboundWebhookUrl,
  getWebhookSigningSecret,
  isBlockedPrivateIp,
} from '../server/services/webhookDispatcher.ts';
import { getSmsProviderAvailability } from '../server/services/smsService.ts';

test('webhook SSRF guard blocks loopback, private, and cloud metadata targets', () => {
  assert.equal(isBlockedPrivateIp('127.0.0.1'), true);
  assert.equal(isBlockedPrivateIp('10.0.0.5'), true);
  assert.equal(isBlockedPrivateIp('169.254.169.254'), true);
  assert.equal(isBlockedPrivateIp('172.16.0.1'), true);
  assert.equal(isBlockedPrivateIp('192.168.1.10'), true);
  assert.equal(isBlockedPrivateIp('::1'), true);
  assert.equal(isBlockedPrivateIp('8.8.8.8'), false);

  assert.throws(() => assertSafeOutboundWebhookUrl('http://localhost:3000/hook'));
  assert.throws(() => assertSafeOutboundWebhookUrl('http://169.254.169.254/latest/meta-data'));
  assert.throws(() => assertSafeOutboundWebhookUrl('ftp://example.com/hook'));

  const ok = assertSafeOutboundWebhookUrl('https://hooks.example.com/skymax');
  assert.equal(ok.hostname, 'hooks.example.com');
});

test('webhook signing secret uses env var or high-entropy ephemeral secret (never hardcoded literal)', () => {
  const secret = getWebhookSigningSecret();
  assert.ok(secret.length >= 32);
  assert.notEqual(secret, 'skymaxpos-dev-webhook-key');
});

test('sms availability helper returns boolean map without exposing credentials', () => {
  const availability = getSmsProviderAvailability('org_demo');
  assert.equal(typeof availability.arkesel, 'boolean');
  assert.equal(typeof availability.hubtel, 'boolean');
  assert.equal(typeof availability.termii, 'boolean');
  assert.equal(typeof availability.twilio, 'boolean');
});
