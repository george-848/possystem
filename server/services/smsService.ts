import { sanitizeWhatsAppPhone } from '../../src/lib/whatsapp.ts';

export type SmsProviderId = 'disabled' | 'arkesel' | 'hubtel' | 'twilio' | 'termii';

export interface SmsDispatchResult {
  sent: boolean;
  provider: SmsProviderId;
  mode: 'live' | 'unconfigured' | 'disabled' | 'failed';
  recipientCount: number;
  message?: string;
  providerResponse?: string;
}

function orgEnvSuffix(organizationId: string): string {
  return organizationId.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase();
}

function envForOrg(baseKey: string, organizationId: string): string {
  const scoped = process.env[`${baseKey}_${orgEnvSuffix(organizationId)}`]?.trim();
  if (scoped) return scoped;
  return process.env[baseKey]?.trim() || '';
}

export function getSmsProviderAvailability(organizationId: string): Record<Exclude<SmsProviderId, 'disabled'>, boolean> {
  return {
    arkesel: Boolean(envForOrg('ARKESEL_API_KEY', organizationId)),
    hubtel: Boolean(
      envForOrg('HUBTEL_CLIENT_ID', organizationId) &&
        envForOrg('HUBTEL_CLIENT_SECRET', organizationId)
    ),
    termii: Boolean(envForOrg('TERMII_API_KEY', organizationId)),
    twilio: Boolean(
      envForOrg('TWILIO_ACCOUNT_SID', organizationId) &&
        envForOrg('TWILIO_AUTH_TOKEN', organizationId) &&
        envForOrg('TWILIO_FROM_NUMBER', organizationId)
    ),
  };
}

export async function dispatchSms(params: {
  organizationId: string;
  provider: SmsProviderId;
  senderId: string;
  recipients: string[];
  message: string;
}): Promise<SmsDispatchResult> {
  const cleanRecipients = Array.from(
    new Set(
      params.recipients
        .map((r) => sanitizeWhatsAppPhone(r))
        .filter((r) => r.length >= 9 && r.length <= 15)
    )
  ).slice(0, 50);

  if (params.provider === 'disabled') {
    return {
      sent: false,
      provider: 'disabled',
      mode: 'disabled',
      recipientCount: cleanRecipients.length,
      message: 'SMS provider is disabled for this organization.',
    };
  }

  if (cleanRecipients.length === 0) {
    return {
      sent: false,
      provider: params.provider,
      mode: 'failed',
      recipientCount: 0,
      message: 'No valid recipient phone numbers provided.',
    };
  }

  const sender = (params.senderId || 'SkymaxPOS').trim().slice(0, 11) || 'SkymaxPOS';
  const text = params.message.trim().slice(0, 480);

  try {
    if (params.provider === 'arkesel') {
      const apiKey = envForOrg('ARKESEL_API_KEY', params.organizationId);
      if (!apiKey) {
        return {
          sent: false,
          provider: 'arkesel',
          mode: 'unconfigured',
          recipientCount: cleanRecipients.length,
          message: 'ARKESEL_API_KEY is not configured on the server.',
        };
      }
      const res = await fetch('https://sms.arkesel.com/api/v2/sms/send', {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender,
          message: text,
          recipients: cleanRecipients,
        }),
        signal: AbortSignal.timeout(8000),
      });
      const body = await res.text().catch(() => '');
      return {
        sent: res.ok,
        provider: 'arkesel',
        mode: res.ok ? 'live' : 'failed',
        recipientCount: cleanRecipients.length,
        message: res.ok ? 'SMS dispatched via Arkesel.' : `Arkesel returned HTTP ${res.status}.`,
        providerResponse: body.slice(0, 200),
      };
    }

    if (params.provider === 'hubtel') {
      const clientId = envForOrg('HUBTEL_CLIENT_ID', params.organizationId);
      const clientSecret = envForOrg('HUBTEL_CLIENT_SECRET', params.organizationId);
      if (!clientId || !clientSecret) {
        return {
          sent: false,
          provider: 'hubtel',
          mode: 'unconfigured',
          recipientCount: cleanRecipients.length,
          message: 'HUBTEL_CLIENT_ID / HUBTEL_CLIENT_SECRET are not configured on the server.',
        };
      }
      const authHeader = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
      let okCount = 0;
      let lastBody = '';
      for (const recipient of cleanRecipients) {
        const res = await fetch('https://smsc.hubtel.com/v1/messages/send', {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            From: sender,
            To: recipient,
            Content: text,
          }),
          signal: AbortSignal.timeout(8000),
        });
        lastBody = await res.text().catch(() => '');
        if (res.ok) okCount += 1;
      }
      return {
        sent: okCount > 0,
        provider: 'hubtel',
        mode: okCount > 0 ? 'live' : 'failed',
        recipientCount: cleanRecipients.length,
        message:
          okCount > 0
            ? `Dispatched ${okCount}/${cleanRecipients.length} SMS message(s) via Hubtel.`
            : 'Hubtel rejected SMS dispatch.',
        providerResponse: lastBody.slice(0, 200),
      };
    }

    if (params.provider === 'termii') {
      const apiKey = envForOrg('TERMII_API_KEY', params.organizationId);
      if (!apiKey) {
        return {
          sent: false,
          provider: 'termii',
          mode: 'unconfigured',
          recipientCount: cleanRecipients.length,
          message: 'TERMII_API_KEY is not configured on the server.',
        };
      }
      const res = await fetch('https://api.ng.termii.com/api/sms/send/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: cleanRecipients,
          from: sender,
          sms: text,
          type: 'plain',
          channel: 'generic',
          api_key: apiKey,
        }),
        signal: AbortSignal.timeout(8000),
      });
      const body = await res.text().catch(() => '');
      return {
        sent: res.ok,
        provider: 'termii',
        mode: res.ok ? 'live' : 'failed',
        recipientCount: cleanRecipients.length,
        message: res.ok ? 'SMS dispatched via Termii.' : `Termii returned HTTP ${res.status}.`,
        providerResponse: body.slice(0, 200),
      };
    }

    if (params.provider === 'twilio') {
      const accountSid = envForOrg('TWILIO_ACCOUNT_SID', params.organizationId);
      const authToken = envForOrg('TWILIO_AUTH_TOKEN', params.organizationId);
      const fromNumber = envForOrg('TWILIO_FROM_NUMBER', params.organizationId);
      if (!accountSid || !authToken || !fromNumber) {
        return {
          sent: false,
          provider: 'twilio',
          mode: 'unconfigured',
          recipientCount: cleanRecipients.length,
          message: 'TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM_NUMBER are not configured.',
        };
      }
      const authHeader = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
      let okCount = 0;
      let lastBody = '';
      for (const recipient of cleanRecipients) {
        const form = new URLSearchParams({
          To: `+${recipient}`,
          From: fromNumber,
          Body: text,
        });
        const res = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: authHeader,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: form.toString(),
            signal: AbortSignal.timeout(8000),
          }
        );
        lastBody = await res.text().catch(() => '');
        if (res.ok) okCount += 1;
      }
      return {
        sent: okCount > 0,
        provider: 'twilio',
        mode: okCount > 0 ? 'live' : 'failed',
        recipientCount: cleanRecipients.length,
        message:
          okCount > 0
            ? `Dispatched ${okCount}/${cleanRecipients.length} SMS message(s) via Twilio.`
            : 'Twilio rejected SMS dispatch.',
        providerResponse: lastBody.slice(0, 200),
      };
    }
  } catch (err) {
    return {
      sent: false,
      provider: params.provider,
      mode: 'failed',
      recipientCount: cleanRecipients.length,
      message: err instanceof Error ? err.message : 'SMS provider network error.',
    };
  }

  return {
    sent: false,
    provider: params.provider,
    mode: 'unconfigured',
    recipientCount: cleanRecipients.length,
    message: 'Unsupported SMS provider.',
  };
}
