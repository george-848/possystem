import crypto from 'crypto';
import nodemailer, { type Transporter } from 'nodemailer';

export interface EmailSendInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  fromName?: string;
}

export interface EmailSendResult {
  emailed: boolean;
  provider?: 'smtp' | 'resend';
  reason?: string;
}

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromAddress: string;
  fromDisplayName?: string;
  replyTo?: string;
}

let cachedTransportKey = '';
let cachedTransporter: Transporter | null = null;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/["\r\n<>]/g, '').trim();
}

export function extractBareEmail(raw: string): string {
  const trimmed = raw.trim();
  const angleMatch = trimmed.match(/<([^<>\s]+@[^<>\s]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : trimmed).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(candidate) ? candidate : '';
}

function extractDisplayName(raw: string): string {
  const trimmed = raw.trim();
  const angleIdx = trimmed.indexOf('<');
  if (angleIdx <= 0) return '';
  return sanitizeHeaderValue(trimmed.slice(0, angleIdx));
}

function isGmailSmtpHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return normalized === 'smtp.gmail.com' || normalized === 'smtp.googlemail.com';
}

export function resolveConfiguredFromAddress(params: {
  smtpHost: string;
  smtpUser: string;
  emailFrom?: string;
}): { address: string; displayName: string } {
  const userBare = extractBareEmail(params.smtpUser) || params.smtpUser.trim();
  const rawFrom = params.emailFrom?.trim() || '';
  const fromBare = rawFrom ? extractBareEmail(rawFrom) : '';
  const fromDisplayName = rawFrom ? extractDisplayName(rawFrom) : '';

  if (!fromBare) {
    return { address: userBare, displayName: fromDisplayName };
  }

  // Gmail SMTP rewrites or fails DMARC when sending from a different unverified domain.
  if (isGmailSmtpHost(params.smtpHost) && fromBare !== userBare.toLowerCase()) {
    return { address: userBare, displayName: fromDisplayName };
  }

  return { address: fromBare, displayName: fromDisplayName };
}

function getSafeEmailLogoUrl(): string {
  const raw = process.env.EMAIL_LOGO_URL?.trim() || '';
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return '';
    // Never embed third-party free image hosts in security emails (major spam trigger).
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('imgur.com') || host.endsWith('postimg.cc') || host.endsWith('ibb.co')) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function getSmtpConfig(): SmtpConfig | null {
  const user = process.env.SMTP_USER?.trim() || '';
  const rawPass = process.env.SMTP_PASS?.trim() || '';
  if (!user || !rawPass) {
    return null;
  }

  const host = process.env.SMTP_HOST?.trim() || 'smtp.gmail.com';
  const portRaw = Number(process.env.SMTP_PORT?.trim() || '465');
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 465;
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE.trim().toLowerCase() === 'true'
      : port === 465;

  // Gmail displays 16-character App Passwords in groups of 4 separated by spaces.
  const pass = rawPass.replace(/\s+/g, '');
  const resolvedFrom = resolveConfiguredFromAddress({
    smtpHost: host,
    smtpUser: user,
    emailFrom: process.env.EMAIL_FROM,
  });
  const replyToBare = extractBareEmail(process.env.EMAIL_REPLY_TO || '');

  return {
    host,
    port,
    secure,
    user,
    pass,
    fromAddress: resolvedFrom.address,
    fromDisplayName: resolvedFrom.displayName || undefined,
    replyTo: replyToBare || extractBareEmail(resolvedFrom.address) || undefined,
  };
}

export function isSmtpConfigured(): boolean {
  return getSmtpConfig() !== null;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function isEmailProviderConfigured(): boolean {
  return isSmtpConfigured() || isResendConfigured();
}

function getOrCreateSmtpTransporter(cfg: SmtpConfig): Transporter {
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const passFingerprint = crypto
    .createHash('sha256')
    .update(cfg.pass)
    .digest('hex')
    .slice(0, 12);
  const key = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${passFingerprint}:${isServerless ? 'sl' : 'pool'}`;
  if (cachedTransporter && cachedTransportKey === key) {
    return cachedTransporter;
  }

  // Do not override `name` with the recipient/SMTP host domain (e.g. gmail.com),
  // as sending a forged HELO/EHLO domain matching the mail host triggers spam filters.
  cachedTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure && cfg.port === 587,
    pool: !isServerless,
    ...(isServerless ? {} : { maxConnections: 3, maxMessages: 50 }),
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 8_000,
    greetingTimeout: 8_000,
    socketTimeout: 12_000,
  });
  cachedTransportKey = key;
  return cachedTransporter;
}

export async function sendEmail(input: EmailSendInput): Promise<EmailSendResult> {
  const smtp = getSmtpConfig();
  if (smtp) {
    try {
      const transporter = getOrCreateSmtpTransporter(smtp);
      const displayName = sanitizeHeaderValue(
        smtp.fromDisplayName || input.fromName || 'SkymaxPOS'
      );
      const fromHeader = displayName
        ? `"${displayName}" <${smtp.fromAddress}>`
        : smtp.fromAddress;
      const entityRefId = crypto.randomUUID();

      // Let the SMTP relay generate authentic Date & Message-ID headers and omit
      // automated/bulk/urgency headers (Auto-Submitted, X-Auto-Response-Suppress,
      // X-Priority) that push first-time messages into Spam folders.
      await transporter.sendMail({
        from: fromHeader,
        replyTo: smtp.replyTo || smtp.fromAddress,
        to: input.to,
        envelope: {
          from: smtp.fromAddress,
          to: input.to,
        },
        subject: input.subject,
        text: input.text,
        html: input.html,
        headers: {
          'X-Entity-Ref-ID': entityRefId,
        },
      });

      return { emailed: true, provider: 'smtp' };
    } catch (err) {
      return {
        emailed: false,
        reason: err instanceof Error ? err.message : 'SMTP delivery failed.',
      };
    }
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (!resendApiKey) {
    return { emailed: false, reason: 'email_provider_not_configured' };
  }

  try {
    const emailFrom =
      process.env.EMAIL_FROM?.trim() ||
      `${sanitizeHeaderValue(input.fromName || 'SkymaxPOS')} <onboarding@resend.dev>`;
    const fromBare = extractBareEmail(emailFrom);
    const replyToBare =
      extractBareEmail(process.env.EMAIL_REPLY_TO || '') ||
      (fromBare && !fromBare.endsWith('@resend.dev') ? fromBare : '');

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: emailFrom,
        ...(replyToBare ? { reply_to: replyToBare } : {}),
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
        headers: {
          'X-Entity-Ref-ID': crypto.randomUUID(),
        },
      }),
    });

    if (!resendRes.ok) {
      const errText = await resendRes.text().catch(() => resendRes.statusText);
      return {
        emailed: false,
        reason: `Email provider rejected request (${resendRes.status}): ${errText.slice(0, 180)}`,
      };
    }

    return { emailed: true, provider: 'resend' };
  } catch (err) {
    return {
      emailed: false,
      reason: err instanceof Error ? err.message : 'Unable to reach email provider.',
    };
  }
}

function buildBrandHeaderHtml(brandLabel: string, color: string): string {
  const safeBrand = escapeHtml(brandLabel);
  const logoUrl = getSafeEmailLogoUrl();
  if (logoUrl) {
    return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0;">
                <tr>
                  <td valign="middle" style="padding-right:10px;">
                    <img src="${escapeHtml(logoUrl)}" alt="${safeBrand}" height="32" style="display:block;border:0;outline:none;text-decoration:none;height:32px;width:auto;max-width:110px;border-radius:6px;" />
                  </td>
                  <td valign="middle">
                    <span style="font-size:15px;font-weight:700;color:${color};line-height:1.2;">${safeBrand}</span>
                  </td>
                </tr>
              </table>`;
  }
  return `<p style="margin:0;font-size:15px;font-weight:700;color:${color};letter-spacing:0.01em;line-height:1.2;">${safeBrand}</p>`;
}

/**
 * Minimal, high-text-ratio HTML layout for one-time security codes.
 * Avoids third-party image hosts, heavy colored banners, and phishing-like
 * styling fingerprints so first-time emails clear spam filters reliably.
 */
function buildMinimalSecurityEmailHtml(params: {
  brandLabel: string;
  title: string;
  recipientEmail: string;
  introText: string;
  code: string;
  expiresInMinutes: number;
  retentionNote: string;
  accentColor: string;
  warningText: string;
}): string {
  const safeCode = escapeHtml(params.code);
  const safeRecipient = escapeHtml(params.recipientEmail);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(params.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <div style="max-width:520px;margin:0 auto;padding:24px 20px;">
    <div style="padding-bottom:16px;border-bottom:1px solid #e2e8f0;">
      ${buildBrandHeaderHtml(params.brandLabel, params.accentColor)}
    </div>
    <div style="padding:22px 0 18px;">
      <p style="margin:0 0 12px;font-size:15px;font-weight:600;color:#0f172a;">${escapeHtml(params.title)}</p>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">Hello,</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
        ${params.introText}
      </p>
      <p style="margin:0 0 18px;padding:14px 16px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:26px;font-weight:700;letter-spacing:4px;color:#0f172a;text-align:center;">
        ${safeCode}
      </p>
      <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#475569;">
        This code expires in ${params.expiresInMinutes} minute${params.expiresInMinutes === 1 ? '' : 's'}. ${escapeHtml(params.retentionNote)}
      </p>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#475569;">
        ${escapeHtml(params.warningText)}
      </p>
    </div>
    <div style="padding-top:14px;border-top:1px solid #e2e8f0;">
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
        Sent to ${safeRecipient} for your SkymaxPOS account. Reply to this email if you need help.
      </p>
    </div>
  </div>
</body>
</html>`;
}

export function buildGoogleOtpEmail(params: {
  recipientEmail: string;
  code: string;
  expiresInMinutes: number;
  purpose: 'signin' | 'signup';
  provider?: 'google' | 'email';
}): { subject: string; html: string; text: string } {
  const actionLabel =
    params.purpose === 'signup'
      ? params.provider === 'email'
        ? 'owner account registration'
        : 'account setup'
      : params.provider === 'email'
        ? 'admin/owner sign-in'
        : 'sign-in';
  const subject = `Your SkymaxPOS verification code: ${params.code}`;

  const html = buildMinimalSecurityEmailHtml({
    brandLabel: 'SkymaxPOS',
    title: 'Verification Code',
    recipientEmail: params.recipientEmail,
    introText: `Use the verification code below to complete your ${escapeHtml(actionLabel)} for ${escapeHtml(params.recipientEmail)}.`,
    code: params.code,
    expiresInMinutes: params.expiresInMinutes,
    retentionNote: 'Once verified, this browser will stay trusted for 3 days.',
    accentColor: '#1d4ed8',
    warningText:
      'If you did not request this code, you can safely ignore this email. No changes will be made to your account.',
  });

  const text = [
    'SkymaxPOS Verification Code',
    '',
    'Hello,',
    `Use the verification code below to complete your ${actionLabel} for ${params.recipientEmail}:`,
    '',
    params.code,
    '',
    `This code expires in ${params.expiresInMinutes} minute${params.expiresInMinutes === 1 ? '' : 's'}. Once verified, this browser will stay trusted for 3 days.`,
    '',
    'If you did not request this code, you can safely ignore this email. No changes will be made to your account.',
    '',
    'Reply to this email if you need help.',
  ].join('\n');

  return { subject, html, text };
}

export const buildLoginOtpEmail = buildGoogleOtpEmail;

export function buildPasswordResetOtpEmail(params: {
  recipientEmail: string;
  code: string;
  expiresInMinutes: number;
}): { subject: string; html: string; text: string } {
  const subject = `Your SkymaxPOS password reset code: ${params.code}`;

  const html = buildMinimalSecurityEmailHtml({
    brandLabel: 'SkymaxPOS',
    title: 'Password Reset Code',
    recipientEmail: params.recipientEmail,
    introText: `We received a request to reset the password for ${escapeHtml(params.recipientEmail)}. Enter the code below on the reset screen to continue.`,
    code: params.code,
    expiresInMinutes: params.expiresInMinutes,
    retentionNote: 'Enter this 6-digit code along with your new password to sign back in.',
    accentColor: '#0f766e',
    warningText:
      'If you did not request a password reset, you can safely ignore this email and your current password will remain unchanged.',
  });

  const text = [
    'SkymaxPOS Password Reset Code',
    '',
    'Hello,',
    `We received a request to reset the password for ${params.recipientEmail}. Enter the code below on the reset screen to continue:`,
    '',
    params.code,
    '',
    `This code expires in ${params.expiresInMinutes} minute${params.expiresInMinutes === 1 ? '' : 's'}. Enter this 6-digit code along with your new password to sign back in.`,
    '',
    'If you did not request a password reset, you can safely ignore this email and your current password will remain unchanged.',
    '',
    'Reply to this email if you need help.',
  ].join('\n');

  return { subject, html, text };
}

export function buildStaffInvitationEmail(params: {
  recipientEmail: string;
  recipientName: string;
  organizationName: string;
  roleName: string;
  branchSummary: string;
  inviteUrl: string;
}): { subject: string; html: string; text: string } {
  const safeOrg = escapeHtml(params.organizationName);
  const safeName = escapeHtml(params.recipientName);
  const safeRole = escapeHtml(params.roleName);
  const safeBranches = escapeHtml(params.branchSummary);
  const safeRecipient = escapeHtml(params.recipientEmail);
  const safeUrl = escapeHtml(params.inviteUrl);
  const subject = `Invitation to join ${params.organizationName} on SkymaxPOS`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <div style="max-width:540px;margin:0 auto;padding:24px 20px;">
    <div style="padding-bottom:16px;border-bottom:1px solid #e2e8f0;">
      ${buildBrandHeaderHtml('SkymaxPOS', '#0f172a')}
    </div>
    <div style="padding:22px 0 18px;">
      <p style="margin:0 0 12px;font-size:16px;font-weight:700;color:#0f172a;">You're invited to ${safeOrg}</p>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">Hello ${safeName},</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
        An administrator has invited you to join <strong>${safeOrg}</strong> on SkymaxPOS.
      </p>
      <div style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;margin:0 0 18px;">
        <p style="margin:0 0 6px;font-size:13px;color:#0f172a;line-height:1.5;">
          <strong>Role:</strong> ${safeRole}
        </p>
        <p style="margin:0;font-size:13px;color:#0f172a;line-height:1.5;">
          <strong>Branch Access:</strong> ${safeBranches}
        </p>
      </div>
      <p style="margin:0 0 18px;">
        <a href="${safeUrl}" style="background-color:#059669;color:#ffffff;padding:11px 20px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600;display:inline-block;">
          Accept Staff Invitation
        </a>
      </p>
      <p style="margin:0;font-size:13px;line-height:1.55;color:#475569;">
        Sign in using your verified email address (<strong>${safeRecipient}</strong>) to activate your account.
      </p>
    </div>
    <div style="padding-top:14px;border-top:1px solid #e2e8f0;">
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
        This invitation was sent to ${safeRecipient} via SkymaxPOS. If you were not expecting it, you can safely ignore this email.
      </p>
    </div>
  </div>
</body>
</html>`;

  const text = [
    `You're invited to ${params.organizationName} on SkymaxPOS`,
    '',
    `Hello ${params.recipientName},`,
    `An administrator has invited you to join ${params.organizationName} on SkymaxPOS.`,
    `Role: ${params.roleName}`,
    `Branch Access: ${params.branchSummary}`,
    `Accept Staff Invitation: ${params.inviteUrl}`,
    '',
    `Sign in using your verified email address (${params.recipientEmail}) to activate your account.`,
  ].join('\n');

  return { subject, html, text };
}

export function buildAlertDigestEmail(params: {
  subject: string;
  bodyText: string;
}): { subject: string; html: string; text: string } {
  const safeSubject = escapeHtml(params.subject);
  const safeBody = escapeHtml(params.bodyText);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${safeSubject}</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <div style="max-width:620px;margin:0 auto;padding:24px 20px;">
    <div style="padding-bottom:16px;border-bottom:1px solid #e2e8f0;">
      ${buildBrandHeaderHtml('SkymaxPOS', '#0f172a')}
    </div>
    <div style="padding:20px 0 18px;">
      <p style="margin:0 0 14px;font-size:16px;font-weight:700;color:#0f172a;">${safeSubject}</p>
      <pre style="white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:13px;line-height:1.55;background:#f8fafc;padding:16px;border-radius:8px;border:1px solid #e2e8f0;margin:0;color:#0f172a;">${safeBody}</pre>
    </div>
    <div style="padding-top:14px;border-top:1px solid #e2e8f0;">
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
        Daily digest sent by SkymaxPOS.
      </p>
    </div>
  </div>
</body>
</html>`;

  return { subject: params.subject, html, text: params.bodyText };
}
