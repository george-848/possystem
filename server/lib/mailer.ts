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

function getOrCreateSmtpTransporter(cfg: SmtpConfig): Transporter {
  const passFingerprint = crypto
    .createHash('sha256')
    .update(cfg.pass)
    .digest('hex')
    .slice(0, 12);
  const key = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${passFingerprint}`;
  if (cachedTransporter && cachedTransportKey === key) {
    return cachedTransporter;
  }

  cachedTransporter = nodemailer.createTransport({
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
      const fromHeader = input.fromName
        ? `"${input.fromName.replace(/["\r\n]/g, '')}" <${smtp.user}>`
        : smtp.fromAddress;

      await transporter.sendMail({
        from: fromHeader,
        to: input.to,
        subject: input.subject,
        text: input.text,
        html: input.html,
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
}): { subject: string; html: string; text: string } {
  const actionLabel =
    params.purpose === 'signup' ? 'Google Account Registration' : 'Google Sign-In Verification';
  const subject = `${params.code} is your SkymaxPOS ${actionLabel} code`;

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:540px;margin:0 auto;padding:28px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;color:#0f172a;">
      <div style="margin-bottom:20px;">
        <span style="display:inline-block;background:#1e3a8a;color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.06em;padding:5px 10px;border-radius:6px;text-transform:uppercase;">SkymaxPOS Security</span>
      </div>
      <h2 style="margin:0 0 10px;font-size:20px;color:#0f172a;">Verify your ${escapeHtml(actionLabel)}</h2>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#334155;">
        Enter this 6-digit verification code for <strong>${escapeHtml(params.recipientEmail)}</strong> to finish signing in. This device will be remembered for 3 days after verification.
      </p>
      <div style="background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;padding:18px 20px;text-align:center;margin:20px 0;">
        <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:8px;color:#1d4ed8;">${escapeHtml(params.code)}</span>
      </div>
      <p style="margin:0 0 8px;font-size:13px;color:#475569;">
        This code expires in <strong>${params.expiresInMinutes} minutes</strong> and can only be used once.
      </p>
      <p style="margin:0;font-size:12px;color:#64748b;">
        If you did not try to sign in with Google, someone may have initiated a login attempt. You can safely ignore this message and review your Google account security.
      </p>
    </div>
  `;

  const text = [
    `SkymaxPOS Security - ${actionLabel}`,
    '',
    `Your 6-digit verification code for ${params.recipientEmail} is: ${params.code}`,
    '',
    `This code expires in ${params.expiresInMinutes} minutes and remembers your trusted device for 3 days.`,
    'If you did not initiate this request, you can ignore this email.',
  ].join('\n');

  return { subject, html, text };
}

export function buildPasswordResetOtpEmail(params: {
  recipientEmail: string;
  code: string;
  expiresInMinutes: number;
}): { subject: string; html: string; text: string } {
  const subject = `${params.code} is your SkymaxPOS password reset code`;

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:540px;margin:0 auto;padding:28px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;color:#0f172a;">
      <div style="margin-bottom:20px;">
        <span style="display:inline-block;background:#1e3a8a;color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.06em;padding:5px 10px;border-radius:6px;text-transform:uppercase;">SkymaxPOS Password Reset</span>
      </div>
      <h2 style="margin:0 0 10px;font-size:20px;color:#0f172a;">Reset your account password</h2>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#334155;">
        Use the 6-digit verification code below to reset the password for <strong>${escapeHtml(params.recipientEmail)}</strong>.
      </p>
      <div style="background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;padding:18px 20px;text-align:center;margin:20px 0;">
        <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:8px;color:#1d4ed8;">${escapeHtml(params.code)}</span>
      </div>
      <p style="margin:0 0 8px;font-size:13px;color:#475569;">
        This code expires in <strong>${params.expiresInMinutes} minutes</strong> and never share it with anyone.
      </p>
      <p style="margin:0;font-size:12px;color:#64748b;">
        If you did not request a password reset, you can safely ignore this message. Your password will remain unchanged.
      </p>
    </div>
  `;

  const text = [
    'SkymaxPOS Password Reset',
    '',
    `Your 6-digit password reset verification code for ${params.recipientEmail} is: ${params.code}`,
    '',
    `This code expires in ${params.expiresInMinutes} minutes. Never share this code with anyone.`,
    'If you did not request a password reset, ignore this message.',
  ].join('\n');

  return { subject, html, text };
}
