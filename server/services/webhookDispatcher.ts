import crypto from 'crypto';
import net from 'net';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '../lib/firebaseAdmin.ts';

const EPHEMERAL_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

export function getWebhookSigningSecret(): string {
  return process.env.WEBHOOK_SIGNING_SECRET?.trim() || EPHEMERAL_WEBHOOK_SECRET;
}

export function isBlockedPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:')
    ) {
      return true;
    }
  }
  return false;
}

export function assertSafeOutboundWebhookUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS webhook destinations are allowed.');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    hostname === 'localhost' ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Private or internal webhook hostnames are blocked.');
  }
  if (net.isIP(hostname) && isBlockedPrivateIp(hostname)) {
    throw new Error('Private or loopback IP webhook targets are blocked.');
  }
  return parsed;
}

export async function signAndDeliverWebhook(params: {
  targetUrl: string;
  organizationId: string;
  event: string;
  payload: Record<string, unknown>;
  isTest?: boolean;
}): Promise<{
  delivered: boolean;
  httpStatus: number;
  responsePreview: string;
  signaturePreview: string;
}> {
  const safeUrl = assertSafeOutboundWebhookUrl(params.targetUrl);
  const envelope = {
    event: params.event,
    organizationId: params.organizationId,
    deliveredAt: new Date().toISOString(),
    ...(params.isTest ? { test: true } : {}),
    data: params.payload,
  };
  const bodyString = JSON.stringify(envelope);
  const signature = crypto
    .createHmac('sha256', getWebhookSigningSecret())
    .update(bodyString)
    .digest('hex');

  try {
    const response = await fetch(safeUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-SkymaxPOS-Event': params.event,
        'X-SkymaxPOS-Signature': `sha256=${signature}`,
      },
      body: bodyString,
      signal: AbortSignal.timeout(7000),
    });
    const responseText = await response.text().catch(() => '');
    return {
      delivered: response.ok,
      httpStatus: response.status,
      responsePreview: responseText.slice(0, 240),
      signaturePreview: `sha256=${signature.slice(0, 12)}...`,
    };
  } catch (err) {
    return {
      delivered: false,
      httpStatus: 0,
      responsePreview:
        err instanceof Error ? err.message : 'Failed to reach webhook target.',
      signaturePreview: `sha256=${signature.slice(0, 12)}...`,
    };
  }
}

export async function dispatchEventWebhooksServer(params: {
  organizationId: string;
  event: string;
  payload: Record<string, unknown>;
  explicitEndpoints?: Array<{ endpointId: string; name: string; targetUrl: string; events: string[]; isActive: boolean }>;
}): Promise<{ attempted: number; succeeded: number; failed: number; results: Array<{ endpointId: string; endpointName: string; delivered: boolean; httpStatus: number; responsePreview: string }> }> {
  let endpoints = params.explicitEndpoints || [];

  if (endpoints.length === 0 && adminDb) {
    try {
      const snap = await adminDb
        .collection('webhookEndpoints')
        .where('organizationId', '==', params.organizationId)
        .limit(50)
        .get();
      endpoints = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          endpointId: String(data.endpointId || d.id),
          name: String(data.name || 'Webhook'),
          targetUrl: String(data.targetUrl || ''),
          events: Array.isArray(data.events) ? data.events.map(String) : [],
          isActive: Boolean(data.isActive),
        };
      });
    } catch {
      return { attempted: 0, succeeded: 0, failed: 0, results: [] };
    }
  }

  const matching = endpoints.filter(
    (ep) =>
      ep.isActive &&
      ep.targetUrl &&
      (ep.events.includes(params.event) || ep.events.includes('*'))
  );

  let succeeded = 0;
  let failed = 0;
  const results: Array<{ endpointId: string; endpointName: string; delivered: boolean; httpStatus: number; responsePreview: string }> = [];

  for (const ep of matching.slice(0, 15)) {
    let outcome: { delivered: boolean; httpStatus: number; responsePreview: string };
    try {
      outcome = await signAndDeliverWebhook({
        targetUrl: ep.targetUrl,
        organizationId: params.organizationId,
        event: params.event,
        payload: params.payload,
      });
    } catch (err) {
      outcome = {
        delivered: false,
        httpStatus: 0,
        responsePreview: err instanceof Error ? err.message : 'Blocked webhook destination.',
      };
    }

    if (outcome.delivered) succeeded += 1;
    else failed += 1;

    results.push({
      endpointId: ep.endpointId,
      endpointName: ep.name,
      delivered: outcome.delivered,
      httpStatus: outcome.httpStatus,
      responsePreview: outcome.responsePreview,
    });

    if (adminDb) {
      const deliveryId = `dlv_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      try {
        await adminDb.collection('webhookDeliveries').doc(deliveryId).set({
          deliveryId,
          organizationId: params.organizationId,
          endpointId: ep.endpointId,
          endpointName: ep.name,
          event: params.event,
          status: outcome.delivered ? 'success' : 'failed',
          httpStatus: outcome.httpStatus,
          responsePreview: outcome.responsePreview.slice(0, 300),
          payloadSummary: JSON.stringify(params.payload).slice(0, 300),
          createdAt: FieldValue.serverTimestamp(),
        });
        await adminDb.collection('webhookEndpoints').doc(ep.endpointId).update({
          lastStatusCode: outcome.httpStatus,
          lastDeliveredAt: new Date().toISOString(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } catch {
        // Non-fatal logging failure on Starter IAM
      }
    }
  }

  return {
    attempted: matching.length,
    succeeded,
    failed,
    results,
  };
}
