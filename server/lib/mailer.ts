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
  const fromAddress = process.env.EMAIL_FROM?.trim() || user;

  return {
    host,
    port,
    secure,
    user,
    pass,
    fromAddress,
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

function extractEmailDomain(address: string): string {
  const match = address.match(/@([^>\s]+)>?\s*$/);
  return match?.[1]?.toLowerCase() || 'gmail.com';
}

function getOrCreateSmtpTransporter(cfg: SmtpConfig): Transporter {
  const passFingerprint = crypto
    .createHash('sha256')
    .update(cfg.pass)
    .digest('hex')
    .slice(0, 12);
  const senderDomain = extractEmailDomain(cfg.user);
  const key = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${senderDomain}:${passFingerprint}`;
  if (cachedTransporter && cachedTransportKey === key) {
    return cachedTransporter;
  }

  cachedTransporter = nodemailer.createTransport({
    name: senderDomain,
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  cachedTransportKey = key;
  return cachedTransporter;
}

export async function sendEmail(input: EmailSendInput): Promise<EmailSendResult> {
  const smtp = getSmtpConfig();
  if (smtp) {
    try {
      const transporter = getOrCreateSmtpTransporter(smtp);
      const displayName = (input.fromName || 'SkymaxPOS').replace(/["\r\n<>]/g, '').trim();
      const fromHeader = displayName ? `"${displayName}" <${smtp.user}>` : smtp.user;
      const senderDomain = extractEmailDomain(smtp.user);

      await transporter.sendMail({
        from: fromHeader,
        sender: smtp.user,
        replyTo: smtp.user,
        to: input.to,
        subject: input.subject,
        text: input.text,
        html: input.html,
        messageId: `<${crypto.randomUUID()}@${senderDomain}>`,
        headers: {
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'OOF, AutoReply',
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
      `${input.fromName || 'SkymaxPOS'} <onboarding@resend.dev>`;

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: emailFrom,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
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

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;color:#1e293b;">
      <p style="margin:0 0 12px;font-size:15px;font-weight:600;color:#0f172a;">SkymaxPOS Verification</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
        Hello,
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
        Use the verification code below to complete your ${escapeHtml(actionLabel)} for <strong>${escapeHtml(params.recipientEmail)}</strong>.
      </p>
      <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:16px;text-align:center;margin:18px 0;">
        <span style="font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#0f172a;">${escapeHtml(params.code)}</span>
      </div>
      <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#475569;">
        This code expires in ${params.expiresInMinutes} minutes. Once verified, this browser is remembered for 3 days.
      </p>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
        If you did not request this code, you can disregard this email.
      </p>
    </div>
  `;

  const text = [
    'SkymaxPOS Verification',
    '',
    'Hello,',
    `Use the verification code below to complete your ${actionLabel} for ${params.recipientEmail}:`,
    '',
    params.code,
    '',
    `This code expires in ${params.expiresInMinutes} minutes. Once verified, this browser is remembered for 3 days.`,
    'If you did not request this code, you can disregard this email.',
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

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;color:#1e293b;">
      <p style="margin:0 0 12px;font-size:15px;font-weight:600;color:#0f172a;">SkymaxPOS Password Reset</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
        Hello,
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
        Use the verification code below to reset the password for <strong>${escapeHtml(params.recipientEmail)}</strong>.
      </p>
      <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:16px;text-align:center;margin:18px 0;">
        <span style="font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#0f172a;">${escapeHtml(params.code)}</span>
      </div>
      <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#475569;">
        This code expires in ${params.expiresInMinutes} minutes.
      </p>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
        If you did not request a password reset, you can disregard this email and your password will stay unchanged.
      </p>
    </div>
  `;

  const text = [
    'SkymaxPOS Password Reset',
    '',
    'Hello,',
    `Use the verification code below to reset the password for ${params.recipientEmail}:`,
    '',
    params.code,
    '',
    `This code expires in ${params.expiresInMinutes} minutes.`,
    'If you did not request a password reset, you can disregard this email and your password will stay unchanged.',
  ].join('\n');

  return { subject, html, text };
}
