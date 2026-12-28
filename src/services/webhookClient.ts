import { apiRequest } from './auditService';
import type { WebhookEndpoint } from '../types/pos';

export type WebhookEventType =
  | 'sale.completed'
  | 'refund.processed'
  | 'order.created'
  | 'stock.adjusted'
  | 'purchase.received'
  | 'customer.created';

export function triggerBusinessWebhook(params: {
  organizationId: string;
  event: WebhookEventType;
  payload: Record<string, unknown>;
  endpoints?: WebhookEndpoint[];
}): void {
  if (!params.organizationId) return;

  const activeMatching = params.endpoints
    ?.filter((ep) => {
      const evts = ep.events as string[];
      return (
        ep.isActive &&
        ep.targetUrl &&
        (evts.includes(params.event) || evts.includes('*'))
      );
    })
    .map((ep) => ({
      endpointId: ep.endpointId,
      name: ep.name,
      targetUrl: ep.targetUrl,
      events: ep.events,
      isActive: ep.isActive,
    }));

  // Non-blocking fire-and-forget dispatch
  void apiRequest('/api/integrations/webhooks/dispatch', {
    method: 'POST',
    body: JSON.stringify({
      organizationId: params.organizationId,
      event: params.event,
      payload: params.payload,
      ...(activeMatching && activeMatching.length > 0 ? { endpoints: activeMatching } : {}),
    }),
  }).catch(() => {
    // Webhooks must never block POS checkout or operational workflows
  });
}
