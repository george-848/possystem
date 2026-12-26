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

  // Do not override `name` with the recipient/SMTP host domain (e.g. gmail.com),
  // as sending a forged HELO/EHLO domain matching the mail host triggers spam filters.
  cachedTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    pool: true,
    maxConnections: 3,
    maxMessages: 50,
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
      const displayName = (input.fromName || 'SkymaxPOS').replace(/["\r\n<>]/g, '').trim();
      const fromHeader = displayName ? `"${displayName}" <${smtp.user}>` : smtp.user;
      const entityRefId = crypto.randomUUID();

      // Let Gmail/SMTP generate authentic Date & Message-ID headers and omit
      // X-Priority / Importance / Priority: urgent headers that trigger spam filters.
      await transporter.sendMail({
        from: fromHeader,
        replyTo: smtp.user,
        to: input.to,
        envelope: {
          from: smtp.user,
          to: input.to,
        },
        subject: input.subject,
        text: input.text,
        html: input.html,
        headers: {
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'OOF, AutoReply',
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
        headers: {
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'OOF, AutoReply',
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

export const SKYMAX_EMAIL_LOGO_URL = 'https://i.imgur.com/qp4tkqX.png';

function buildEmailLogoHeaderHtml(brandLabel: string, labelColor: string): string {
  const safeBrand = escapeHtml(brandLabel);
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0;">
                <tr>
                  <td valign="middle" style="padding-right:10px;">
                    <img src="${SKYMAX_EMAIL_LOGO_URL}" alt="${safeBrand}" height="38" style="display:block;border:0;outline:none;text-decoration:none;height:38px;width:auto;max-width:110px;border-radius:8px;" />
                  </td>
                  <td valign="middle">
                    <p style="margin:0;font-size:13px;font-weight:700;letter-spacing:0.06em;color:${labelColor};text-transform:uppercase;line-height:1.2;">
                      ${safeBrand}
                    </p>
                  </td>
                </tr>
              </table>`;
}

function buildStyledSecurityEmailHtml(params: {
  brandLabel: string;
  title: string;
  recipientEmail: string;
  introText: string;
  code: string;
  expiresInMinutes: number;
  retentionNote: string;
  headerBg: string;
  codeBg: string;
  codeBorder: string;
  codeColor: string;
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
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#eef2f7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:${params.headerBg};padding:20px 26px;">
              ${buildEmailLogoHeaderHtml(params.brandLabel, '#e0f2fe')}
              <h1 style="margin:10px 0 0;font-size:20px;font-weight:700;color:#ffffff;line-height:1.3;">
                ${escapeHtml(params.title)}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 26px 20px;background-color:#ffffff;">
              <p style="margin:0 0 12px;font-size:14px;color:#0f172a;font-weight:600;">Hello,</p>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
                ${params.introText}
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;">
                <tr>
                  <td align="center" style="background-color:${params.codeBg};border:1px solid ${params.codeBorder};border-radius:10px;padding:16px 14px;">
                    <p style="margin:0 0 4px;font-size:11px;font-weight:600;color:#475569;text-transform:uppercase;letter-spacing:0.08em;">
                      One-Time Verification Code
                    </p>
                    <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:7px;color:${params.codeColor};line-height:1.25;">
                      ${safeCode}
                    </p>
                    <p style="margin:6px 0 0;font-size:12px;color:#475569;">
                      Valid for ${params.expiresInMinutes} minute${params.expiresInMinutes === 1 ? '' : 's'}
                    </p>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 14px;font-size:13px;line-height:1.6;color:#334155;">
                ${escapeHtml(params.retentionNote)}
              </p>
              <p style="margin:0;padding:12px 14px;background-color:#f8fafc;border-left:3px solid ${params.codeBorder};border-radius:4px;font-size:12px;line-height:1.55;color:#475569;">
                ${escapeHtml(params.warningText)}
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 26px;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                This email was sent to ${safeRecipient} for your SkymaxPOS account. If you need help, you can reply directly to this message.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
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
  const subject = `${params.code} is your SkymaxPOS verification code`;

  const html = buildStyledSecurityEmailHtml({
    brandLabel: 'SkymaxPOS',
    title: 'Verification Code',
    recipientEmail: params.recipientEmail,
    introText: `Use the code below to complete your ${escapeHtml(actionLabel)} for ${escapeHtml(params.recipientEmail)}.`,
    code: params.code,
    expiresInMinutes: params.expiresInMinutes,
    retentionNote: 'Once verified, this browser will be remembered as trusted for 3 days.',
    headerBg: '#1d4ed8',
    codeBg: '#eff6ff',
    codeBorder: '#3b82f6',
    codeColor: '#0f172a',
    warningText:
      'For your account safety, please do not share this code with anyone. If you did not request it, you can ignore this email and no changes will be made.',
  });

  const text = [
    'SkymaxPOS Verification Code',
    '',
    'Hello,',
    `Use the code below to complete your ${actionLabel} for ${params.recipientEmail}:`,
    '',
    params.code,
    '',
    `This code is valid for ${params.expiresInMinutes} minutes. Once verified, this browser will be remembered as trusted for 3 days.`,
    '',
    'For your account safety, please do not share this code with anyone. If you did not request it, you can ignore this email and no changes will be made.',
    '',
    'If you need help, you can reply directly to this message.',
  ].join('\n');

  return { subject, html, text };
}

export const buildLoginOtpEmail = buildGoogleOtpEmail;

export function buildPasswordResetOtpEmail(params: {
  recipientEmail: string;
  code: string;
  expiresInMinutes: number;
}): { subject: string; html: string; text: string } {
  const subject = `${params.code} is your SkymaxPOS password reset code`;

  const html = buildStyledSecurityEmailHtml({
    brandLabel: 'SkymaxPOS',
    title: 'Password Reset Code',
    recipientEmail: params.recipientEmail,
    introText: `We received a request to reset the password for ${escapeHtml(params.recipientEmail)}. Enter the code below on the reset screen to continue.`,
    code: params.code,
    expiresInMinutes: params.expiresInMinutes,
    retentionNote: 'Enter this 6-digit code along with your new password to sign back in.',
    headerBg: '#0f766e',
    codeBg: '#f0fdfa',
    codeBorder: '#14b8a6',
    codeColor: '#0f172a',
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
    `This code is valid for ${params.expiresInMinutes} minutes. Enter this 6-digit code along with your new password to sign back in.`,
    '',
    'If you did not request a password reset, you can safely ignore this email and your current password will remain unchanged.',
    '',
    'If you need help, you can reply directly to this message.',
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
  const subject = `Staff Invitation: Join ${params.organizationName} on SkymaxPOS`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#eef2f7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:540px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:#0f172a;padding:20px 26px;">
              ${buildEmailLogoHeaderHtml('SkymaxPOS', '#38bdf8')}
              <h1 style="margin:10px 0 0;font-size:20px;font-weight:700;color:#ffffff;line-height:1.3;">
                You're invited to ${safeOrg}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 26px 20px;background-color:#ffffff;">
              <p style="margin:0 0 12px;font-size:14px;color:#0f172a;font-weight:600;">Hello ${safeName},</p>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
                An administrator has invited you to join <strong>${safeOrg}</strong> on SkymaxPOS.
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px;">
                <tr>
                  <td style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;">
                    <p style="margin:0 0 6px;font-size:13px;color:#0f172a;line-height:1.5;">
                      <strong>Role:</strong> ${safeRole}
                    </p>
                    <p style="margin:0;font-size:13px;color:#0f172a;line-height:1.5;">
                      <strong>Branch Access:</strong> ${safeBranches}
                    </p>
                  </td>
                </tr>
              </table>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px;">
                <tr>
                  <td align="center" style="border-radius:8px;background-color:#059669;">
                    <a href="${safeUrl}" style="background-color:#059669;color:#ffffff;padding:12px 22px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600;display:inline-block;">
                      Accept Staff Invitation
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0;font-size:13px;line-height:1.55;color:#475569;">
                Sign in using your verified email address (<strong>${safeRecipient}</strong>) to activate your account.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 26px;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                This invitation was sent to ${safeRecipient} via SkymaxPOS. If you were not expecting it, you can safely ignore this email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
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
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#eef2f7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:620px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:#0f172a;padding:20px 26px;">
              ${buildEmailLogoHeaderHtml('SkymaxPOS', '#38bdf8')}
              <h1 style="margin:10px 0 0;font-size:18px;font-weight:700;color:#ffffff;line-height:1.3;">
                ${safeSubject}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 26px;background-color:#ffffff;">
              <pre style="white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:13px;line-height:1.55;background:#f8fafc;padding:16px;border-radius:8px;border:1px solid #e2e8f0;margin:0;color:#0f172a;">${safeBody}</pre>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 26px;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                Automated daily digest sent by SkymaxPOS.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject: params.subject, html, text: params.bodyText };
}

