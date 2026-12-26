// server/vercelEntry.ts
import crypto5 from "crypto";
import express from "express";

// src/lib/money.ts
function calculateOrderTotals(items, orderDiscountMinor, defaultTaxRateBps, taxIncludedInPrice = false) {
  let subtotalMinor = 0;
  let lineDiscountsMinor = 0;
  let cogsMinor = 0;
  let taxableBaseMinor = 0;
  for (const item of items) {
    const grossMinor = Math.max(0, Math.round(item.unitPriceMinor * item.quantity));
    const clampedDiscount = Math.min(grossMinor, Math.max(0, Math.round(item.discountMinor)));
    const netAfterLineDiscount = grossMinor - clampedDiscount;
    subtotalMinor += grossMinor;
    lineDiscountsMinor += clampedDiscount;
    cogsMinor += Math.max(0, Math.round(item.costPriceMinor * item.quantity));
    if (item.taxCategory === "standard") {
      taxableBaseMinor += netAfterLineDiscount;
    }
  }
  const afterLineDiscounts = Math.max(0, subtotalMinor - lineDiscountsMinor);
  const safeOrderDiscount = Math.min(afterLineDiscounts, Math.max(0, Math.round(orderDiscountMinor)));
  const discountRatio = afterLineDiscounts > 0 ? (afterLineDiscounts - safeOrderDiscount) / afterLineDiscounts : 1;
  const adjustedTaxableBase = Math.round(taxableBaseMinor * discountRatio);
  const rateBps = Math.max(0, defaultTaxRateBps);
  const taxMinor = rateBps === 0 ? 0 : taxIncludedInPrice ? Math.round(adjustedTaxableBase * rateBps / (1e4 + rateBps)) : Math.round(adjustedTaxableBase * rateBps / 1e4);
  const totalDiscountMinor = lineDiscountsMinor + safeOrderDiscount;
  const totalMinor = taxIncludedInPrice ? Math.max(0, subtotalMinor - totalDiscountMinor) : Math.max(0, subtotalMinor - totalDiscountMinor + taxMinor);
  return {
    subtotalMinor,
    discountMinor: totalDiscountMinor,
    taxMinor,
    totalMinor,
    cogsMinor
  };
}

// server/lib/mailer.ts
import crypto from "crypto";
import nodemailer from "nodemailer";
var cachedTransportKey = "";
var cachedTransporter = null;
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function getSmtpConfig() {
  const user = process.env.SMTP_USER?.trim() || "";
  const rawPass = process.env.SMTP_PASS?.trim() || "";
  if (!user || !rawPass) {
    return null;
  }
  const host = process.env.SMTP_HOST?.trim() || "smtp.gmail.com";
  const portRaw = Number(process.env.SMTP_PORT?.trim() || "465");
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 465;
  const secure = process.env.SMTP_SECURE !== void 0 ? process.env.SMTP_SECURE.trim().toLowerCase() === "true" : port === 465;
  const pass = rawPass.replace(/\s+/g, "");
  const fromAddress = process.env.EMAIL_FROM?.trim() || user;
  return {
    host,
    port,
    secure,
    user,
    pass,
    fromAddress
  };
}
function isSmtpConfigured() {
  return getSmtpConfig() !== null;
}
function isResendConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}
function isEmailProviderConfigured() {
  return isSmtpConfigured() || isResendConfigured();
}
function getOrCreateSmtpTransporter(cfg) {
  const passFingerprint = crypto.createHash("sha256").update(cfg.pass).digest("hex").slice(0, 12);
  const key = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${passFingerprint}`;
  if (cachedTransporter && cachedTransportKey === key) {
    return cachedTransporter;
  }
  cachedTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    pool: true,
    maxConnections: 3,
    maxMessages: 50,
    auth: {
      user: cfg.user,
      pass: cfg.pass
    },
    connectionTimeout: 8e3,
    greetingTimeout: 8e3,
    socketTimeout: 12e3
  });
  cachedTransportKey = key;
  return cachedTransporter;
}
async function sendEmail(input) {
  const smtp = getSmtpConfig();
  if (smtp) {
    try {
      const transporter = getOrCreateSmtpTransporter(smtp);
      const displayName = (input.fromName || "SkymaxPOS").replace(/["\r\n<>]/g, "").trim();
      const fromHeader = displayName ? `"${displayName}" <${smtp.user}>` : smtp.user;
      const entityRefId = crypto.randomUUID();
      await transporter.sendMail({
        from: fromHeader,
        replyTo: smtp.user,
        to: input.to,
        envelope: {
          from: smtp.user,
          to: input.to
        },
        subject: input.subject,
        text: input.text,
        html: input.html,
        headers: {
          "Auto-Submitted": "auto-generated",
          "X-Auto-Response-Suppress": "OOF, AutoReply",
          "X-Entity-Ref-ID": entityRefId
        }
      });
      return { emailed: true, provider: "smtp" };
    } catch (err) {
      return {
        emailed: false,
        reason: err instanceof Error ? err.message : "SMTP delivery failed."
      };
    }
  }
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (!resendApiKey) {
    return { emailed: false, reason: "email_provider_not_configured" };
  }
  try {
    const emailFrom = process.env.EMAIL_FROM?.trim() || `${input.fromName || "SkymaxPOS"} <onboarding@resend.dev>`;
    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: emailFrom,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
        headers: {
          "Auto-Submitted": "auto-generated",
          "X-Auto-Response-Suppress": "OOF, AutoReply",
          "X-Entity-Ref-ID": crypto.randomUUID()
        }
      })
    });
    if (!resendRes.ok) {
      const errText = await resendRes.text().catch(() => resendRes.statusText);
      return {
        emailed: false,
        reason: `Email provider rejected request (${resendRes.status}): ${errText.slice(0, 180)}`
      };
    }
    return { emailed: true, provider: "resend" };
  } catch (err) {
    return {
      emailed: false,
      reason: err instanceof Error ? err.message : "Unable to reach email provider."
    };
  }
}
var SKYMAX_EMAIL_LOGO_URL = "https://i.imgur.com/qp4tkqX.png";
function buildEmailLogoHeaderHtml(brandLabel, labelColor) {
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
function buildStyledSecurityEmailHtml(params) {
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
              ${buildEmailLogoHeaderHtml(params.brandLabel, "#e0f2fe")}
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
                      Valid for ${params.expiresInMinutes} minute${params.expiresInMinutes === 1 ? "" : "s"}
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
function buildGoogleOtpEmail(params) {
  const actionLabel = params.purpose === "signup" ? params.provider === "email" ? "owner account registration" : "account setup" : params.provider === "email" ? "admin/owner sign-in" : "sign-in";
  const subject = `${params.code} is your SkymaxPOS verification code`;
  const html = buildStyledSecurityEmailHtml({
    brandLabel: "SkymaxPOS",
    title: "Verification Code",
    recipientEmail: params.recipientEmail,
    introText: `Use the code below to complete your ${escapeHtml(actionLabel)} for ${escapeHtml(params.recipientEmail)}.`,
    code: params.code,
    expiresInMinutes: params.expiresInMinutes,
    retentionNote: "Once verified, this browser will be remembered as trusted for 3 days.",
    headerBg: "#1d4ed8",
    codeBg: "#eff6ff",
    codeBorder: "#3b82f6",
    codeColor: "#0f172a",
    warningText: "For your account safety, please do not share this code with anyone. If you did not request it, you can ignore this email and no changes will be made."
  });
  const text = [
    "SkymaxPOS Verification Code",
    "",
    "Hello,",
    `Use the code below to complete your ${actionLabel} for ${params.recipientEmail}:`,
    "",
    params.code,
    "",
    `This code is valid for ${params.expiresInMinutes} minutes. Once verified, this browser will be remembered as trusted for 3 days.`,
    "",
    "For your account safety, please do not share this code with anyone. If you did not request it, you can ignore this email and no changes will be made.",
    "",
    "If you need help, you can reply directly to this message."
  ].join("\n");
  return { subject, html, text };
}
var buildLoginOtpEmail = buildGoogleOtpEmail;
function buildPasswordResetOtpEmail(params) {
  const subject = `${params.code} is your SkymaxPOS password reset code`;
  const html = buildStyledSecurityEmailHtml({
    brandLabel: "SkymaxPOS",
    title: "Password Reset Code",
    recipientEmail: params.recipientEmail,
    introText: `We received a request to reset the password for ${escapeHtml(params.recipientEmail)}. Enter the code below on the reset screen to continue.`,
    code: params.code,
    expiresInMinutes: params.expiresInMinutes,
    retentionNote: "Enter this 6-digit code along with your new password to sign back in.",
    headerBg: "#0f766e",
    codeBg: "#f0fdfa",
    codeBorder: "#14b8a6",
    codeColor: "#0f172a",
    warningText: "If you did not request a password reset, you can safely ignore this email and your current password will remain unchanged."
  });
  const text = [
    "SkymaxPOS Password Reset Code",
    "",
    "Hello,",
    `We received a request to reset the password for ${params.recipientEmail}. Enter the code below on the reset screen to continue:`,
    "",
    params.code,
    "",
    `This code is valid for ${params.expiresInMinutes} minutes. Enter this 6-digit code along with your new password to sign back in.`,
    "",
    "If you did not request a password reset, you can safely ignore this email and your current password will remain unchanged.",
    "",
    "If you need help, you can reply directly to this message."
  ].join("\n");
  return { subject, html, text };
}
function buildStaffInvitationEmail(params) {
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
              ${buildEmailLogoHeaderHtml("SkymaxPOS", "#38bdf8")}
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
    "",
    `Hello ${params.recipientName},`,
    `An administrator has invited you to join ${params.organizationName} on SkymaxPOS.`,
    `Role: ${params.roleName}`,
    `Branch Access: ${params.branchSummary}`,
    `Accept Staff Invitation: ${params.inviteUrl}`,
    "",
    `Sign in using your verified email address (${params.recipientEmail}) to activate your account.`
  ].join("\n");
  return { subject, html, text };
}

// server/middleware/requestAuth.ts
import crypto3 from "crypto";

// server/lib/firebaseTokenVerifier.ts
import crypto2 from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
function loadFirebaseAppletConfig() {
  let moduleDir = "";
  try {
    moduleDir = path.dirname(fileURLToPath(import.meta.url));
  } catch {
    moduleDir = process.cwd();
  }
  const candidates = [
    path.resolve(process.cwd(), "firebase-applet-config.json"),
    path.resolve(moduleDir, "../firebase-applet-config.json"),
    path.resolve(moduleDir, "../../firebase-applet-config.json")
  ];
  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        return JSON.parse(fs.readFileSync(configPath, "utf8"));
      }
    } catch {
    }
  }
  return {};
}
var fileConfig = loadFirebaseAppletConfig();
var rawProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim() || fileConfig.projectId?.trim() || "";
var rawDatabaseId = process.env.FIRESTORE_DATABASE_ID?.trim() || fileConfig.firestoreDatabaseId?.trim() || "ai-studio-c407e108-91a5-4af6-afa9-6e7048272a3f";
var hasValidProjectId = Boolean(rawProjectId) && rawProjectId !== "remixed-project-id";
var resolvedFirebaseProjectId = hasValidProjectId ? rawProjectId : null;
var DEFAULT_PLATFORM_ADMINS = ["appiahkubi848@gmail.com"];
function getConfiguredPlatformAdminEmails() {
  const envEmails = (process.env.PLATFORM_ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return /* @__PURE__ */ new Set([
    ...DEFAULT_PLATFORM_ADMINS.map((e) => e.toLowerCase()),
    ...envEmails
  ]);
}
function isConfiguredPlatformAdminEmail(email) {
  if (!email) return false;
  return getConfiguredPlatformAdminEmails().has(email.trim().toLowerCase());
}
var cachedAdminAuthAttempted = false;
var cachedAdminAuthInstance = null;
async function getSafeAdminAuth() {
  if (!resolvedFirebaseProjectId) return null;
  if (cachedAdminAuthAttempted) return cachedAdminAuthInstance;
  cachedAdminAuthAttempted = true;
  try {
    const [{ getApp, getApps, initializeApp }, { getAuth }] = await Promise.all([
      import("firebase-admin/app"),
      import("firebase-admin/auth")
    ]);
    const app = getApps().length > 0 ? getApp() : initializeApp({ projectId: resolvedFirebaseProjectId });
    cachedAdminAuthInstance = getAuth(app);
    return cachedAdminAuthInstance;
  } catch {
    cachedAdminAuthInstance = null;
    return null;
  }
}
var GOOGLE_SECURE_TOKEN_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
var cachedCerts = null;
var cachedCertsExpiresAtMs = 0;
async function fetchGooglePublicCerts() {
  if (cachedCerts && Date.now() < cachedCertsExpiresAtMs) {
    return cachedCerts;
  }
  const response = await fetch(GOOGLE_SECURE_TOKEN_CERTS_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch authentication public certificates (${response.status}).`);
  }
  const cacheControl = response.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = await response.json();
  cachedCerts = certs;
  cachedCertsExpiresAtMs = Date.now() + Math.max(60, maxAgeSec) * 1e3;
  return certs;
}
function decodeBase64UrlJson(segment) {
  const json = Buffer.from(segment, "base64url").toString("utf8");
  return JSON.parse(json);
}
async function verifyIdTokenWithPublicCerts(token, projectId) {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed authentication token.");
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    throw new Error("Invalid authentication token header.");
  }
  let certs = await fetchGooglePublicCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    cachedCertsExpiresAtMs = 0;
    certs = await fetchGooglePublicCerts();
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error("Unknown authentication token key ID.");
  }
  const verifier = crypto2.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureValid = verifier.verify(certPem, Buffer.from(signatureB64, "base64url"));
  if (!signatureValid) {
    throw new Error("Invalid authentication token signature.");
  }
  const payload = decodeBase64UrlJson(payloadB64);
  const nowSec = Math.floor(Date.now() / 1e3);
  if (payload.aud !== projectId) {
    throw new Error("Authentication token audience mismatch.");
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("Authentication token issuer mismatch.");
  }
  if (typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 128) {
    throw new Error("Invalid authentication token subject.");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    throw new Error("Expired authentication token.");
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) {
    throw new Error("Invalid authentication token issued-at timestamp.");
  }
  if (typeof payload.auth_time === "number" && payload.auth_time > nowSec + 300) {
    throw new Error("Invalid authentication token auth_time.");
  }
  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email : void 0,
    emailVerified: Boolean(payload.email_verified),
    signInProvider: typeof payload.firebase?.sign_in_provider === "string" ? payload.firebase.sign_in_provider : void 0
  };
}
async function verifyFirebaseIdToken(token) {
  if (!resolvedFirebaseProjectId) {
    throw new Error("FIREBASE_PROJECT_NOT_CONFIGURED");
  }
  const adminAuth = await getSafeAdminAuth();
  if (adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const signInProvider = decoded.firebase?.sign_in_provider;
      return {
        uid: decoded.uid,
        email: decoded.email,
        emailVerified: Boolean(decoded.email_verified),
        signInProvider: typeof signInProvider === "string" ? signInProvider : void 0
      };
    } catch (err) {
      const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
      if (code.startsWith("auth/")) {
        throw err;
      }
    }
  }
  return verifyIdTokenWithPublicCerts(token, resolvedFirebaseProjectId);
}

// server/middleware/requestAuth.ts
function attachRequestContext(req, res, next) {
  const requestId = req.headers["x-request-id"] || crypto3.randomUUID();
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
}
var RATE_WINDOW_MS = 6e4;
var RATE_MAX_REQUESTS = 360;
var RATE_CLEANUP_THRESHOLD = 1e3;
var rateBuckets = /* @__PURE__ */ new Map();
function apiRateLimiter(req, res, next) {
  const key = req.ip || "unknown";
  const now = Date.now();
  if (rateBuckets.size > RATE_CLEANUP_THRESHOLD) {
    for (const [entryKey, entryBucket] of rateBuckets.entries()) {
      if (now > entryBucket.resetAt) {
        rateBuckets.delete(entryKey);
      }
    }
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    next();
    return;
  }
  if (bucket.count >= RATE_MAX_REQUESTS) {
    res.status(429).json({
      error: "Too many requests. Please slow down and try again shortly.",
      requestId: req.requestId
    });
    return;
  }
  bucket.count += 1;
  next();
}
async function requireFirebaseAuth(req, res, next) {
  if (!resolvedFirebaseProjectId) {
    res.status(503).json({
      error: "Authentication service is not configured.",
      requestId: req.requestId
    });
    return;
  }
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({
      error: "Missing Authorization Bearer token.",
      requestId: req.requestId
    });
    return;
  }
  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({
      error: "Empty authentication token.",
      requestId: req.requestId
    });
    return;
  }
  try {
    const verified = await verifyFirebaseIdToken(token);
    if (!verified.emailVerified && verified.signInProvider !== "password") {
      res.status(403).json({
        error: "Verified email address is required.",
        requestId: req.requestId
      });
      return;
    }
    req.authUser = verified;
    next();
  } catch {
    res.status(401).json({
      error: "Invalid or expired authentication token.",
      requestId: req.requestId
    });
  }
}

// server/routes/otpApi.ts
import { Router } from "express";

// server/lib/otpService.ts
import crypto4 from "crypto";
var firestoreAdapter = null;
var firestoreBackoffUntilMs = 0;
var FIRESTORE_OTP_TIMEOUT_MS = 1200;
var FIRESTORE_BACKOFF_MS = 6e4;
function getActiveFirestoreAdapter() {
  if (!firestoreAdapter) return null;
  if (Date.now() < firestoreBackoffUntilMs) {
    return null;
  }
  if (!firestoreAdapter.getDb() || firestoreAdapter.isUnavailable()) {
    return null;
  }
  return firestoreAdapter;
}
function isTimeoutError(err) {
  if (!(err instanceof Error)) return false;
  return /timed?\s*out|deadline/i.test(err.message);
}
function handleFirestoreOtpError(adapter, err) {
  if (adapter.isPermissionError(err) || isTimeoutError(err)) {
    firestoreBackoffUntilMs = Date.now() + FIRESTORE_BACKOFF_MS;
    return;
  }
  throw err;
}
var OTP_TTL_MS = 10 * 60 * 1e3;
var OTP_RESEND_COOLDOWN_MS = 60 * 1e3;
var OTP_MAX_ATTEMPTS = 5;
var TRUSTED_DEVICE_TTL_MS = 3 * 24 * 60 * 60 * 1e3;
var ephemeralSigningKey = null;
function getOtpSigningKey() {
  const configured = process.env.OTP_SIGNING_SECRET?.trim() || process.env.WEBHOOK_SIGNING_SECRET?.trim();
  if (configured) return configured;
  const fallbackSecret = process.env.SMTP_PASS?.trim() || process.env.RESEND_API_KEY?.trim() || process.env.PAYSTACK_SECRET_KEY?.trim() || process.env.FIREBASE_PRIVATE_KEY?.trim();
  if (fallbackSecret) {
    return crypto4.createHash("sha256").update(`skymaxpos-otp-signing:v1:${fallbackSecret}`).digest();
  }
  if (!ephemeralSigningKey) {
    ephemeralSigningKey = crypto4.randomBytes(32);
  }
  return ephemeralSigningKey;
}
var inMemoryChallenges = /* @__PURE__ */ new Map();
var inMemoryTrustedDevices = /* @__PURE__ */ new Map();
var consumedChallengeIds = /* @__PURE__ */ new Map();
function pruneMemoryCaches(nowMs = Date.now()) {
  if (inMemoryChallenges.size > 500) {
    for (const [k, v] of inMemoryChallenges.entries()) {
      if (nowMs > v.expiresAtMs + 6e4) {
        inMemoryChallenges.delete(k);
      }
    }
  }
  if (inMemoryTrustedDevices.size > 1e3) {
    for (const [k, v] of inMemoryTrustedDevices.entries()) {
      if (nowMs > v.expiresAtMs) {
        inMemoryTrustedDevices.delete(k);
      }
    }
  }
  if (consumedChallengeIds.size > 1e3) {
    for (const [k, exp] of consumedChallengeIds.entries()) {
      if (nowMs > exp) {
        consumedChallengeIds.delete(k);
      }
    }
  }
}
function generateSixDigitOtp() {
  return String(crypto4.randomInt(1e5, 1e6));
}
function hashOtpCode(code, salt) {
  return crypto4.createHmac("sha256", getOtpSigningKey()).update(`${salt}:${code.trim()}`).digest("hex");
}
function verifyOtpHash(code, salt, expectedHex) {
  const candidateHex = hashOtpCode(code, salt);
  const a = Buffer.from(candidateHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto4.timingSafeEqual(a, b);
}
function hashIdentifier(raw) {
  return crypto4.createHash("sha256").update(raw.trim()).digest("hex");
}
function maskEmailAddress(email) {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) return "***";
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}
function signPayload(payloadObj) {
  const body = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
  const sig = crypto4.createHmac("sha256", getOtpSigningKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifySignedPayload(token) {
  if (!token || typeof token !== "string") return null;
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;
  const body = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto4.createHmac("sha256", getOtpSigningKey()).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length === 0 || sigBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!crypto4.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
function createTrustProof(params) {
  const issuedAtMs = params.issuedAtMs ?? Date.now();
  const expiresAtMs = params.expiresAtMs ?? issuedAtMs + TRUSTED_DEVICE_TTL_MS;
  const payload = {
    uid: params.uid,
    dh: hashIdentifier(params.deviceId),
    iat: issuedAtMs,
    exp: expiresAtMs
  };
  return {
    token: signPayload(payload),
    issuedAtMs,
    expiresAtMs
  };
}
function verifyTrustProof(token, expectedUid, expectedDeviceId, nowMs = Date.now()) {
  if (!token) return { valid: false };
  const payload = verifySignedPayload(token);
  if (!payload) return { valid: false };
  if (payload.uid !== expectedUid) return { valid: false };
  if (payload.dh !== hashIdentifier(expectedDeviceId)) return { valid: false };
  if (!Number.isFinite(payload.exp) || nowMs >= payload.exp) {
    return { valid: false };
  }
  return {
    valid: true,
    issuedAtMs: payload.iat,
    expiresAtMs: payload.exp
  };
}
function getChallengeDocId(scope, subjectKey) {
  const prefix = scope === "google_auth" ? "google" : scope === "email_auth" ? "email" : "reset";
  return `${prefix}_${hashIdentifier(subjectKey)}`;
}
function getTrustedDeviceDocId(uid, deviceId) {
  return `${uid}_${hashIdentifier(deviceId)}`;
}
async function readChallengeRecord(docId) {
  const mem = inMemoryChallenges.get(docId);
  if (mem) {
    return mem;
  }
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      const snap = await adapter.withTimeout(
        db.collection("authOtpChallenges").doc(docId).get(),
        FIRESTORE_OTP_TIMEOUT_MS
      );
      if (snap.exists) {
        const data = snap.data();
        inMemoryChallenges.set(docId, data);
        return data;
      }
      return null;
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
  return null;
}
async function writeChallengeRecord(docId, record) {
  inMemoryChallenges.set(docId, record);
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      await adapter.withTimeout(
        db.collection("authOtpChallenges").doc(docId).set(record),
        FIRESTORE_OTP_TIMEOUT_MS
      );
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
}
async function deleteChallengeRecord(docId) {
  inMemoryChallenges.delete(docId);
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      await adapter.withTimeout(
        db.collection("authOtpChallenges").doc(docId).delete(),
        FIRESTORE_OTP_TIMEOUT_MS
      );
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
}
async function clearOtpChallenge(scope, subjectKey) {
  const docId = getChallengeDocId(scope, subjectKey);
  await deleteChallengeRecord(docId);
}
async function isTrustedDeviceActive(params) {
  const nowMs = params.nowMs ?? Date.now();
  pruneMemoryCaches(nowMs);
  const trustDocId = getTrustedDeviceDocId(params.uid, params.deviceId);
  const mem = inMemoryTrustedDevices.get(trustDocId);
  if (mem) {
    if (nowMs < mem.expiresAtMs) {
      return { trusted: true, trustedUntil: mem.expiresAtMs };
    }
    inMemoryTrustedDevices.delete(trustDocId);
  }
  const verifiedProof = verifyTrustProof(
    params.trustProof,
    params.uid,
    params.deviceId,
    nowMs
  );
  if (verifiedProof.valid && verifiedProof.expiresAtMs) {
    return { trusted: true, trustedUntil: verifiedProof.expiresAtMs };
  }
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      const snap = await adapter.withTimeout(
        db.collection("authTrustedDevices").doc(trustDocId).get(),
        FIRESTORE_OTP_TIMEOUT_MS
      );
      if (snap.exists) {
        const data = snap.data();
        if (data.uid === params.uid && data.deviceIdHash === hashIdentifier(params.deviceId) && Number.isFinite(data.expiresAtMs) && nowMs < data.expiresAtMs) {
          inMemoryTrustedDevices.set(trustDocId, data);
          return { trusted: true, trustedUntil: data.expiresAtMs };
        }
        return { trusted: false, trustedUntil: null };
      }
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
  return { trusted: false, trustedUntil: null };
}
async function grantTrustedDevice(params) {
  const nowMs = params.nowMs ?? Date.now();
  const expiresAtMs = nowMs + TRUSTED_DEVICE_TTL_MS;
  const trustId = getTrustedDeviceDocId(params.uid, params.deviceId);
  const record = {
    trustId,
    uid: params.uid,
    deviceIdHash: hashIdentifier(params.deviceId),
    trustedAtMs: nowMs,
    expiresAtMs
  };
  inMemoryTrustedDevices.set(trustId, record);
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      await adapter.withTimeout(
        db.collection("authTrustedDevices").doc(trustId).set(record),
        FIRESTORE_OTP_TIMEOUT_MS
      );
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
  const { token: trustProof } = createTrustProof({
    uid: params.uid,
    deviceId: params.deviceId,
    issuedAtMs: nowMs,
    expiresAtMs
  });
  return { trustedUntil: expiresAtMs, trustProof };
}
async function issueOtpChallenge(params) {
  const nowMs = params.nowMs ?? Date.now();
  pruneMemoryCaches(nowMs);
  const docId = getChallengeDocId(params.scope, params.subjectKey);
  const existing = await readChallengeRecord(docId);
  if (existing && nowMs < existing.cooldownUntilMs && nowMs < existing.expiresAtMs) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((existing.cooldownUntilMs - nowMs) / 1e3)
    );
    return { allowed: false, retryAfterSeconds };
  }
  const code = generateSixDigitOtp();
  const challengeId = crypto4.randomUUID();
  const otpHash = hashOtpCode(code, challengeId);
  const expiresAtMs = nowMs + OTP_TTL_MS;
  const cooldownUntilMs = nowMs + OTP_RESEND_COOLDOWN_MS;
  const record = {
    challengeId,
    scope: params.scope,
    subjectKey: params.subjectKey,
    email: params.email.trim().toLowerCase(),
    otpHash,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    cooldownUntilMs,
    expiresAtMs,
    createdAtMs: nowMs
  };
  await writeChallengeRecord(docId, record);
  const challengeToken = signPayload({
    cid: challengeId,
    sc: params.scope,
    sub: params.subjectKey,
    h: otpHash,
    exp: expiresAtMs
  });
  return {
    allowed: true,
    code,
    challengeToken,
    expiresInMinutes: Math.round(OTP_TTL_MS / 6e4),
    cooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1e3)
  };
}
async function verifyOtpChallenge(params) {
  const nowMs = params.nowMs ?? Date.now();
  pruneMemoryCaches(nowMs);
  const docId = getChallengeDocId(params.scope, params.subjectKey);
  let record = await readChallengeRecord(docId);
  if (!record && params.challengeToken) {
    const tokenPayload = verifySignedPayload(params.challengeToken);
    if (tokenPayload && tokenPayload.sc === params.scope && tokenPayload.sub === params.subjectKey && !consumedChallengeIds.has(tokenPayload.cid)) {
      record = {
        challengeId: tokenPayload.cid,
        scope: tokenPayload.sc,
        subjectKey: tokenPayload.sub,
        email: "",
        otpHash: tokenPayload.h,
        attempts: 0,
        maxAttempts: OTP_MAX_ATTEMPTS,
        cooldownUntilMs: nowMs,
        expiresAtMs: tokenPayload.exp,
        createdAtMs: nowMs
      };
    }
  }
  if (!record || consumedChallengeIds.has(record.challengeId)) {
    return {
      ok: false,
      code: "challenge_not_found",
      message: "Verification code not found or already used. Request a new code."
    };
  }
  if (nowMs > record.expiresAtMs) {
    await deleteChallengeRecord(docId);
    return {
      ok: false,
      code: "challenge_expired",
      message: "This verification code has expired. Request a new 6-digit code."
    };
  }
  if (record.attempts >= record.maxAttempts) {
    return {
      ok: false,
      code: "too_many_attempts",
      message: "Too many incorrect attempts. Request a new verification code.",
      attemptsRemaining: 0
    };
  }
  const matches = verifyOtpHash(params.code, record.challengeId, record.otpHash);
  if (!matches) {
    const nextAttempts = record.attempts + 1;
    const updated = { ...record, attempts: nextAttempts };
    await writeChallengeRecord(docId, updated);
    const remaining = Math.max(0, record.maxAttempts - nextAttempts);
    return {
      ok: false,
      code: remaining === 0 ? "too_many_attempts" : "invalid_code",
      message: remaining === 0 ? "Too many incorrect attempts. Request a new verification code." : `Invalid verification code. ${remaining} attempt(s) remaining.`,
      attemptsRemaining: remaining
    };
  }
  consumedChallengeIds.set(record.challengeId, record.expiresAtMs + 6e4);
  await deleteChallengeRecord(docId);
  return { ok: true };
}
async function resolveEmailPasswordOtpRequirement(params) {
  if (isConfiguredPlatformAdminEmail(params.email)) {
    return { otpEligible: true, accountKind: "owner_admin" };
  }
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      const [userSnap, ownedOrgSnap] = await Promise.all([
        adapter.withTimeout(db.collection("users").doc(params.uid).get(), 2e3),
        adapter.withTimeout(
          db.collection("organizations").where("ownerUid", "==", params.uid).limit(1).get(),
          2e3
        )
      ]);
      if (!ownedOrgSnap.empty) {
        return { otpEligible: true, accountKind: "owner_admin" };
      }
      if (!userSnap.exists) {
        return { otpEligible: true, accountKind: "signup" };
      }
      const userData = userSnap.data();
      if (userData.createdByAdmin === true) {
        return { otpEligible: false, accountKind: "staff" };
      }
      const roleId = typeof userData.roleId === "string" ? userData.roleId : "";
      const orgId = typeof userData.organizationId === "string" ? userData.organizationId : "";
      const [roleSnap, membershipSnap] = await Promise.all([
        roleId ? adapter.withTimeout(db.collection("roles").doc(roleId).get(), 2e3) : Promise.resolve(null),
        orgId ? adapter.withTimeout(
          db.collection("tenantMemberships").doc(`${orgId}_${params.uid}`).get(),
          2e3
        ) : Promise.resolve(null)
      ]);
      const membershipData = membershipSnap?.exists ? membershipSnap.data() : null;
      if (membershipData?.isOwner === true && membershipData?.status === "active") {
        return { otpEligible: true, accountKind: "owner_admin" };
      }
      const roleScope = roleSnap?.exists ? roleSnap.data().scope : void 0;
      if (roleScope === "organization" || roleId.endsWith("_role_super_admin")) {
        return { otpEligible: true, accountKind: "owner_admin" };
      }
      return { otpEligible: false, accountKind: "staff" };
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
  if (params.hintKind === "staff") {
    return { otpEligible: false, accountKind: "staff" };
  }
  return {
    otpEligible: true,
    accountKind: params.hintKind === "signup" ? "signup" : "owner_admin"
  };
}

// server/validation/schemas.ts
import { z } from "zod";
var ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
function isHttpOrHttpsUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
var FeatureKeySchema = z.enum([
  "basic_pos",
  "basic_reports",
  "multi_branch",
  "stock_transfers",
  "advanced_inventory",
  "purchasing",
  "loyalty_credit",
  "advanced_analytics",
  "advanced_permissions",
  "audit_logs",
  "multi_business",
  "warehouse_management",
  "wholesale_pricing",
  "custom_branding",
  "custom_reports",
  "accounting_hr_assets",
  "online_storefront",
  "custom_integrations",
  "priority_support",
  "crm_manufacturing",
  "bom_manufacturing",
  "advanced_security"
]);
var QuotaResourceSchema = z.enum(["branches", "terminals", "staff", "products"]);
var BillingCycleSchema = z.enum(["monthly", "annual"]);
var PlanIdSchema = z.string().min(2).max(64).regex(ID_REGEX);
var CheckoutVerifySchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  branchId: z.string().min(2).max(128).regex(ID_REGEX),
  locationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  locationName: z.string().trim().max(160).optional(),
  terminalId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  defaultTaxRateBps: z.number().int().min(0).max(5e3),
  taxIncludedInPrice: z.boolean().optional(),
  orderDiscountMinor: z.number().int().min(0),
  loyaltyDiscountMinor: z.number().int().min(0).optional().default(0),
  storeCreditUsedMinor: z.number().int().min(0).optional().default(0),
  allowCreditSale: z.boolean().optional().default(false),
  items: z.array(
    z.object({
      productId: z.string().min(2).max(128),
      quantity: z.number().positive().max(1e5),
      unitPriceMinor: z.number().int().min(0),
      costPriceMinor: z.number().int().min(0),
      discountMinor: z.number().int().min(0),
      taxCategory: z.enum(["standard", "exempt", "zero"])
    })
  ).min(1).max(200),
  payments: z.array(
    z.object({
      method: z.enum(["cash", "mobile_money", "card", "bank_transfer", "store_credit"]),
      amountMinor: z.number().int().min(0),
      reference: z.string().max(120).optional()
    })
  ).min(0).max(6)
});
var CsvExportSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  filename: z.string().min(1).max(80).regex(ID_REGEX),
  headers: z.array(z.string().max(120)).min(1).max(40),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(40)).max(5e3)
});
var InvitationEmailSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  invitationId: z.string().min(2).max(128),
  recipientEmail: z.string().email().max(160),
  recipientName: z.string().min(2).max(160),
  organizationName: z.string().min(1).max(160),
  roleName: z.string().min(1).max(100),
  branchSummary: z.string().min(1).max(300),
  inviteUrl: z.string().url().max(500).refine(isHttpOrHttpsUrl, "Invite URL must use http:// or https://.")
});
var TenantRegisterSchema = z.object({
  businessName: z.string().trim().min(2).max(160),
  registrationNumber: z.string().trim().max(80).optional(),
  email: z.string().trim().email().max(160).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  country: z.string().trim().min(2).max(80).default("Ghana"),
  currency: z.string().trim().min(3).max(8).default("GHS"),
  currencySymbol: z.string().trim().min(1).max(8).default("GH\u20B5"),
  timezone: z.string().trim().min(2).max(80).default("Africa/Accra"),
  defaultTaxRateBps: z.number().int().min(0).max(5e3).default(1500),
  taxLabel: z.string().trim().max(40).optional(),
  branchName: z.string().trim().min(2).max(160),
  branchCity: z.string().trim().max(100).optional(),
  branchRegion: z.string().trim().max(100).optional(),
  branchAddress: z.string().trim().max(300).optional(),
  branchPhone: z.string().trim().max(40).optional(),
  planId: z.enum(["starter", "professional", "business", "enterprise", "solo", "growth"]).default("starter"),
  seedStarterCategories: z.boolean().default(true)
});
var EntitlementCheckSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  featureKey: FeatureKeySchema.optional(),
  quotaResource: QuotaResourceSchema.optional(),
  increment: z.number().int().min(1).max(1e3).default(1)
});
var TerminalCreateSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  branchId: z.string().min(2).max(128).regex(ID_REGEX),
  terminalCode: z.string().trim().min(2).max(40).optional(),
  name: z.string().trim().min(2).max(120),
  deviceLabel: z.string().trim().max(120).optional(),
  defaultLocationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  defaultLocationName: z.string().trim().max(160).optional()
});
var TerminalUpdateSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  name: z.string().trim().min(2).max(120).optional(),
  deviceLabel: z.string().trim().max(120).optional(),
  defaultLocationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  defaultLocationName: z.string().trim().max(160).optional(),
  status: z.enum(["active", "suspended"]).optional()
});
var PaystackCheckoutSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  planId: PlanIdSchema,
  billingCycle: BillingCycleSchema,
  channel: z.enum(["card", "mobile_money", "bank_transfer"]).default("mobile_money"),
  mobileMoneyNetwork: z.enum(["mtn", "telecel", "airteltigo", "unknown"]).optional(),
  callbackUrl: z.string().url().max(500).refine(isHttpOrHttpsUrl, "Callback URL must use http:// or https://.").optional()
});
var PaystackVerifySchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  reference: z.string().trim().min(4).max(128)
});
var PlanChangeSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  targetPlanId: PlanIdSchema,
  targetBillingCycle: BillingCycleSchema,
  immediate: z.boolean().default(false)
});
var SupportTicketCreateSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  subject: z.string().trim().min(2).max(160),
  category: z.enum(["billing", "technical", "entitlements", "onboarding", "other"]),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  message: z.string().trim().min(2).max(2e3)
});
var AdminTenantCreateSchema = z.object({
  businessName: z.string().trim().min(2).max(160),
  ownerEmail: z.string().trim().email().max(160),
  ownerName: z.string().trim().min(2).max(160).optional(),
  ownerUid: z.string().trim().min(2).max(128).regex(ID_REGEX).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  country: z.string().trim().min(2).max(80).default("Ghana"),
  currency: z.string().trim().min(3).max(8).default("GHS"),
  currencySymbol: z.string().trim().min(1).max(8).default("GH\u20B5"),
  planId: PlanIdSchema.default("starter"),
  billingCycle: BillingCycleSchema.default("monthly"),
  status: z.enum(["trial", "active"]).default("trial"),
  deploymentMode: z.enum(["shared", "dedicated"]).default("shared")
});
var AdminTenantStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
  reason: z.string().trim().max(300).optional()
});
var AdminAssignPlanSchema = z.object({
  planId: PlanIdSchema,
  billingCycle: BillingCycleSchema,
  status: z.enum(["trial", "active", "grace_period", "past_due", "expired", "suspended", "cancelled"]),
  periodDays: z.number().int().min(1).max(1095).optional(),
  customLimits: z.object({
    maxBranches: z.number().int().min(1).nullable().optional(),
    maxTerminals: z.number().int().min(1).nullable().optional(),
    maxStaff: z.number().int().min(1).nullable().optional(),
    maxProducts: z.number().int().min(1).nullable().optional(),
    fairUseProductCap: z.number().int().min(1).optional()
  }).optional()
});
var AdminPlanUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  tagline: z.string().trim().max(160).optional(),
  description: z.string().trim().max(500).optional(),
  monthlyPriceMinor: z.number().int().min(0).optional(),
  annualPriceMinor: z.number().int().min(0).optional(),
  trialDays: z.number().int().min(0).max(90).optional(),
  gracePeriodDays: z.number().int().min(0).max(60).optional(),
  isCustomPricing: z.boolean().optional(),
  status: z.enum(["active", "archived"]).optional(),
  limits: z.object({
    maxBranches: z.number().int().min(1).nullable(),
    maxTerminals: z.number().int().min(1).nullable(),
    maxStaff: z.number().int().min(1).nullable(),
    maxProducts: z.number().int().min(1).nullable(),
    fairUseProductCap: z.number().int().min(1).optional()
  }).optional(),
  features: z.record(FeatureKeySchema, z.boolean()).optional()
});
var AdminOverrideCreateSchema = z.object({
  tenantId: z.string().min(2).max(128).regex(ID_REGEX),
  featureKey: FeatureKeySchema.optional(),
  enabled: z.boolean().optional(),
  limitOverrides: z.object({
    maxBranches: z.number().int().min(1).nullable().optional(),
    maxTerminals: z.number().int().min(1).nullable().optional(),
    maxStaff: z.number().int().min(1).nullable().optional(),
    maxProducts: z.number().int().min(1).nullable().optional(),
    fairUseProductCap: z.number().int().min(1).optional()
  }).optional(),
  reason: z.string().trim().min(2).max(300),
  durationDays: z.number().int().min(1).max(36500).default(14),
  permanent: z.boolean().optional()
});
var AdminTicketUpdateSchema = z.object({
  status: z.enum(["open", "in_progress", "resolved", "closed"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  adminNotes: z.string().trim().max(2e3).optional()
});
var AdminTenantUpdateSchema = z.object({
  businessName: z.string().trim().min(2).max(160).optional(),
  ownerEmail: z.string().trim().email().max(160).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  country: z.string().trim().min(2).max(80).optional(),
  currency: z.string().trim().min(3).max(8).optional(),
  currencySymbol: z.string().trim().min(1).max(8).optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  defaultTaxRateBps: z.number().int().min(0).max(5e3).optional(),
  taxLabel: z.string().trim().max(40).optional(),
  registrationNumber: z.string().trim().max(80).optional(),
  address: z.string().trim().max(300).optional(),
  allowNegativeInventory: z.boolean().optional(),
  status: z.enum(["active", "suspended"]).optional(),
  suspensionReason: z.string().trim().max(300).optional(),
  deploymentMode: z.enum(["shared", "dedicated"]).optional(),
  customDomain: z.string().trim().max(160).optional(),
  branding: z.object({
    primaryColor: z.string().trim().max(32).optional(),
    logoUrl: z.string().trim().max(65536).optional(),
    receiptTagline: z.string().trim().max(200).optional()
  }).optional()
});
var AdminTenantCleanSchema = z.object({
  scope: z.enum(["operational", "all_data"]),
  confirmText: z.string().trim().min(1).max(160).optional()
});
var AdminDatabaseCleanSchema = z.object({
  mode: z.enum(["orphans_and_stale", "operational_all_tenants", "full_wipe"]),
  preserveTenantId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  confirmPhrase: z.string().trim().min(1).max(80).optional()
});
var WhatsAppDispatchSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  recipientPhone: z.string().trim().min(7).max(30),
  message: z.string().trim().min(1).max(3e3),
  sendMode: z.enum(["wa_me", "cloud_api"]).optional(),
  phoneNumberId: z.string().trim().regex(/^\d{6,32}$/, "Phone Number ID must contain digits only.").optional()
});
var WebhookTestSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  targetUrl: z.string().trim().url().max(500).refine(isHttpOrHttpsUrl, "Webhook URL must use http:// or https://."),
  event: z.string().trim().min(2).max(80).default("sale.completed"),
  payload: z.record(z.string(), z.unknown()).optional()
});
var PublicStorefrontOrderSchema = z.object({
  customerName: z.string().trim().min(2).max(120),
  customerPhone: z.string().trim().min(7).max(32),
  customerEmail: z.string().trim().email().max(160).optional().or(z.literal("")),
  fulfillmentType: z.enum(["pickup", "delivery"]),
  deliveryAddress: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(500).optional(),
  items: z.array(
    z.object({
      productId: z.string().min(1).max(128),
      quantity: z.number().int().min(1).max(500)
    })
  ).min(1).max(50)
});
var TerminalHeartbeatSchema = z.object({
  tabId: z.string().trim().min(4).max(128).regex(/^[a-zA-Z0-9_.\-]+$/),
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  organizationName: z.string().trim().max(160).optional(),
  branchId: z.string().trim().min(1).max(128).regex(ID_REGEX),
  branchCode: z.string().trim().max(32).optional(),
  branchName: z.string().trim().max(160).optional(),
  userName: z.string().trim().max(160).optional(),
  roleName: z.string().trim().max(120).optional(),
  cashSessionId: z.string().trim().max(128).regex(ID_REGEX).optional(),
  terminalName: z.string().trim().max(120).optional(),
  route: z.string().trim().max(160).optional(),
  status: z.enum(["online", "offline", "disconnecting", "signed_out"]),
  queuedCount: z.number().int().min(0).max(1e4).default(0)
});
var DEVICE_ID_REGEX = /^[a-zA-Z0-9_.\-]{8,128}$/;
var GoogleOtpStatusSchema = z.object({
  deviceId: z.string().trim().regex(DEVICE_ID_REGEX, "Invalid device identifier."),
  trustProof: z.string().trim().max(1024).optional(),
  accountKind: z.enum(["owner_admin", "signup", "staff"]).optional()
});
var GoogleOtpSendSchema = z.object({
  deviceId: z.string().trim().regex(DEVICE_ID_REGEX, "Invalid device identifier."),
  purpose: z.enum(["signin", "signup"]).default("signin")
});
var GoogleOtpVerifySchema = z.object({
  deviceId: z.string().trim().regex(DEVICE_ID_REGEX, "Invalid device identifier."),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit verification code."),
  challengeToken: z.string().trim().max(1024).optional(),
  trustDevice: z.boolean().optional().default(true)
});
var PasswordResetOtpSendSchema = z.object({
  email: z.string().trim().email().max(160)
});
var PasswordResetOtpConfirmSchema = z.object({
  email: z.string().trim().email().max(160),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit verification code."),
  newPassword: z.string().min(8, "Password must be at least 8 characters.").max(128),
  challengeToken: z.string().trim().max(1024).optional()
});

// server/routes/otpApi.ts
var otpRouter = Router();
var AUTH_OTP_WINDOW_MS = 10 * 60 * 1e3;
var AUTH_OTP_MAX_ATTEMPTS = 25;
var authOtpBuckets = /* @__PURE__ */ new Map();
function authOtpRateLimiter(req, res, next) {
  const key = `${req.ip || "unknown"}:${req.path}`;
  const now = Date.now();
  if (authOtpBuckets.size > 1e3) {
    for (const [entryKey, bucket] of authOtpBuckets.entries()) {
      if (now > bucket.resetAt) {
        authOtpBuckets.delete(entryKey);
      }
    }
  }
  const existing = authOtpBuckets.get(key);
  if (!existing || now > existing.resetAt) {
    authOtpBuckets.set(key, { count: 1, resetAt: now + AUTH_OTP_WINDOW_MS });
    next();
    return;
  }
  if (existing.count >= AUTH_OTP_MAX_ATTEMPTS) {
    res.status(429).json({
      error: "Too many verification attempts. Please wait a few minutes before trying again.",
      code: "rate_limited",
      requestId: req.requestId
    });
    return;
  }
  existing.count += 1;
  next();
}
function isFirebaseAuthIamError(err) {
  if (!err || typeof err !== "object") return false;
  const anyErr = err;
  const code = String(anyErr.code || "").toLowerCase();
  const msg = String(anyErr.message || "").toLowerCase();
  return code.includes("insufficient-permission") || code.includes("permission-denied") || code.includes("invalid-credential") || code.includes("internal-error") || msg.includes("insufficient permission") || msg.includes("permission_denied") || msg.includes("could not load the default credentials") || msg.includes("default credentials") || msg.includes("access token") || msg.includes("metadata") || msg.includes("identitytoolkit") || msg.includes("has not been used in project") || msg.includes("it is disabled");
}
function getLoginOtpScopeForProvider(provider) {
  if (provider === "google.com") return "google_auth";
  if (provider === "password") return "email_auth";
  return null;
}
async function handleLoginOtpStatus(req, res) {
  const parsed = GoogleOtpStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid device verification check payload.",
      requestId: req.requestId
    });
    return;
  }
  const provider = req.authUser?.signInProvider || "unknown";
  const emailConfigured = isEmailProviderConfigured();
  const maskedEmail = req.authUser?.email ? maskEmailAddress(req.authUser.email) : void 0;
  if (provider !== "google.com" && provider !== "password") {
    res.json({
      otpRequired: false,
      trusted: true,
      trustedUntil: null,
      provider,
      maskedEmail,
      emailConfigured,
      requestId: req.requestId
    });
    return;
  }
  try {
    let resolvedKind = "google";
    if (provider === "password") {
      const requirement = await resolveEmailPasswordOtpRequirement({
        uid: req.authUser.uid,
        email: req.authUser?.email,
        hintKind: parsed.data.accountKind
      });
      resolvedKind = requirement.accountKind;
      if (!requirement.otpEligible) {
        res.json({
          otpRequired: false,
          trusted: true,
          trustedUntil: null,
          provider,
          accountKind: "staff",
          maskedEmail,
          emailConfigured,
          requestId: req.requestId
        });
        return;
      }
    }
    const trust = await isTrustedDeviceActive({
      uid: req.authUser.uid,
      deviceId: parsed.data.deviceId,
      trustProof: parsed.data.trustProof
    });
    res.json({
      otpRequired: !trust.trusted,
      trusted: trust.trusted,
      trustedUntil: trust.trustedUntil,
      provider,
      accountKind: resolvedKind,
      maskedEmail,
      emailConfigured,
      requestId: req.requestId
    });
  } catch {
    res.status(500).json({
      error: "Unable to check trusted device status.",
      requestId: req.requestId
    });
  }
}
async function handleLoginOtpSend(req, res) {
  const parsed = GoogleOtpSendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid OTP request payload.",
      requestId: req.requestId
    });
    return;
  }
  const provider = req.authUser?.signInProvider || "";
  const scope = getLoginOtpScopeForProvider(provider);
  if (!scope) {
    res.status(400).json({
      error: "Email OTP verification applies only to Google or Admin/Owner email authentication.",
      requestId: req.requestId
    });
    return;
  }
  const recipientEmail = req.authUser?.email?.trim();
  if (!recipientEmail) {
    res.status(400).json({
      error: "No email address is associated with this account.",
      requestId: req.requestId
    });
    return;
  }
  if (!isEmailProviderConfigured()) {
    res.status(503).json({
      error: "Email verification delivery is not configured on the server yet. Contact your administrator.",
      code: "email_provider_not_configured",
      requestId: req.requestId
    });
    return;
  }
  try {
    const challenge = await issueOtpChallenge({
      scope,
      subjectKey: req.authUser.uid,
      email: recipientEmail
    });
    if (!challenge.allowed) {
      res.status(429).json({
        error: `Please wait ${challenge.retryAfterSeconds}s before requesting a new verification code.`,
        code: "otp_cooldown",
        retryAfterSeconds: challenge.retryAfterSeconds,
        requestId: req.requestId
      });
      return;
    }
    const emailContent = buildLoginOtpEmail({
      recipientEmail,
      code: challenge.code,
      expiresInMinutes: challenge.expiresInMinutes,
      purpose: parsed.data.purpose,
      provider: provider === "password" ? "email" : "google"
    });
    const sendResult = await sendEmail({
      to: recipientEmail,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
      fromName: "SkymaxPOS"
    });
    if (!sendResult.emailed) {
      await clearOtpChallenge(scope, req.authUser.uid);
      res.status(502).json({
        error: sendResult.reason || "Failed to deliver verification email via SMTP.",
        code: "email_delivery_failed",
        requestId: req.requestId
      });
      return;
    }
    res.json({
      sent: true,
      challengeToken: challenge.challengeToken,
      expiresInMinutes: challenge.expiresInMinutes,
      cooldownSeconds: challenge.cooldownSeconds,
      maskedEmail: maskEmailAddress(recipientEmail),
      provider: sendResult.provider,
      requestId: req.requestId
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Unable to send verification code.",
      requestId: req.requestId
    });
  }
}
async function handleLoginOtpVerify(req, res) {
  const parsed = GoogleOtpVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Enter a valid 6-digit verification code.",
      requestId: req.requestId
    });
    return;
  }
  const provider = req.authUser?.signInProvider || "";
  const scope = getLoginOtpScopeForProvider(provider);
  if (!scope) {
    res.status(400).json({
      error: "Email OTP verification applies only to Google or Admin/Owner email authentication.",
      requestId: req.requestId
    });
    return;
  }
  try {
    const verification = await verifyOtpChallenge({
      scope,
      subjectKey: req.authUser.uid,
      code: parsed.data.code,
      challengeToken: parsed.data.challengeToken
    });
    if (!verification.ok) {
      res.status(verification.code === "too_many_attempts" ? 429 : 400).json({
        error: verification.message,
        code: verification.code,
        attemptsRemaining: verification.attemptsRemaining,
        requestId: req.requestId
      });
      return;
    }
    const trust = await grantTrustedDevice({
      uid: req.authUser.uid,
      deviceId: parsed.data.deviceId
    });
    res.json({
      verified: true,
      trusted: true,
      trustedUntil: trust.trustedUntil,
      trustProof: trust.trustProof,
      requestId: req.requestId
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Unable to verify verification code.",
      requestId: req.requestId
    });
  }
}
otpRouter.post("/auth/google-otp/status", requireFirebaseAuth, handleLoginOtpStatus);
otpRouter.post("/auth/login-otp/status", requireFirebaseAuth, handleLoginOtpStatus);
otpRouter.post(
  "/auth/google-otp/send",
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpSend
);
otpRouter.post(
  "/auth/login-otp/send",
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpSend
);
otpRouter.post(
  "/auth/google-otp/verify",
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpVerify
);
otpRouter.post(
  "/auth/login-otp/verify",
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpVerify
);
otpRouter.post(
  "/auth/password-reset/send",
  authOtpRateLimiter,
  async (req, res) => {
    const parsed = PasswordResetOtpSendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Enter a valid email address.",
        requestId: req.requestId
      });
      return;
    }
    if (!isEmailProviderConfigured()) {
      res.status(503).json({
        error: "Email delivery is not configured on the server yet. Use the password reset link option below instead.",
        code: "email_provider_not_configured",
        requestId: req.requestId
      });
      return;
    }
    const adminAuth = await getSafeAdminAuth();
    if (!adminAuth) {
      res.status(503).json({
        error: "Instant OTP password reset is not enabled on this deployment. Use the password reset link option below instead.",
        code: "password_reset_admin_unavailable",
        requestId: req.requestId
      });
      return;
    }
    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const maskedEmail = maskEmailAddress(normalizedEmail);
    try {
      try {
        await adminAuth.getUserByEmail(normalizedEmail);
      } catch (lookupErr) {
        const errCode = typeof lookupErr === "object" && lookupErr !== null && "code" in lookupErr ? String(lookupErr.code) : "";
        if (errCode === "auth/user-not-found") {
          res.json({
            sent: true,
            expiresInMinutes: 10,
            cooldownSeconds: 60,
            maskedEmail,
            requestId: req.requestId
          });
          return;
        }
        if (isFirebaseAuthIamError(lookupErr)) {
          res.status(503).json({
            error: "Instant OTP password reset is not enabled on this deployment. Use the password reset link option below instead.",
            code: "password_reset_admin_unavailable",
            requestId: req.requestId
          });
          return;
        }
        throw lookupErr;
      }
      const challenge = await issueOtpChallenge({
        scope: "password_reset",
        subjectKey: normalizedEmail,
        email: normalizedEmail
      });
      if (!challenge.allowed) {
        res.status(429).json({
          error: `Please wait ${challenge.retryAfterSeconds}s before requesting another reset code.`,
          code: "otp_cooldown",
          retryAfterSeconds: challenge.retryAfterSeconds,
          requestId: req.requestId
        });
        return;
      }
      const emailContent = buildPasswordResetOtpEmail({
        recipientEmail: normalizedEmail,
        code: challenge.code,
        expiresInMinutes: challenge.expiresInMinutes
      });
      const sendResult = await sendEmail({
        to: normalizedEmail,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
        fromName: "SkymaxPOS"
      });
      if (!sendResult.emailed) {
        await clearOtpChallenge("password_reset", normalizedEmail);
        res.status(502).json({
          error: sendResult.reason || "Failed to send password reset code via SMTP.",
          code: "email_delivery_failed",
          requestId: req.requestId
        });
        return;
      }
      res.json({
        sent: true,
        challengeToken: challenge.challengeToken,
        expiresInMinutes: challenge.expiresInMinutes,
        cooldownSeconds: challenge.cooldownSeconds,
        maskedEmail,
        provider: sendResult.provider,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Unable to process password reset request.",
        requestId: req.requestId
      });
    }
  }
);
otpRouter.post(
  "/auth/password-reset/confirm",
  authOtpRateLimiter,
  async (req, res) => {
    const parsed = PasswordResetOtpConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Check your verification code and new password.",
        requestId: req.requestId
      });
      return;
    }
    const adminAuth = await getSafeAdminAuth();
    if (!adminAuth) {
      res.status(503).json({
        error: "Instant OTP password reset is not enabled on this deployment. Use the password reset link option instead.",
        code: "password_reset_admin_unavailable",
        requestId: req.requestId
      });
      return;
    }
    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    try {
      let userRecord;
      try {
        userRecord = await adminAuth.getUserByEmail(normalizedEmail);
      } catch (lookupErr) {
        const errCode = typeof lookupErr === "object" && lookupErr !== null && "code" in lookupErr ? String(lookupErr.code) : "";
        if (errCode === "auth/user-not-found") {
          res.status(400).json({
            error: "Verification code is invalid or expired.",
            code: "invalid_code",
            requestId: req.requestId
          });
          return;
        }
        if (isFirebaseAuthIamError(lookupErr)) {
          res.status(503).json({
            error: "Instant OTP password reset is not enabled on this deployment. Use the password reset link option instead.",
            code: "password_reset_admin_unavailable",
            requestId: req.requestId
          });
          return;
        }
        throw lookupErr;
      }
      const verification = await verifyOtpChallenge({
        scope: "password_reset",
        subjectKey: normalizedEmail,
        code: parsed.data.code,
        challengeToken: parsed.data.challengeToken
      });
      if (!verification.ok) {
        res.status(verification.code === "too_many_attempts" ? 429 : 400).json({
          error: verification.message,
          code: verification.code,
          attemptsRemaining: verification.attemptsRemaining,
          requestId: req.requestId
        });
        return;
      }
      try {
        await adminAuth.updateUser(userRecord.uid, {
          password: parsed.data.newPassword
        });
      } catch (updateErr) {
        if (isFirebaseAuthIamError(updateErr)) {
          res.status(503).json({
            error: "Direct password update is not enabled on this deployment. Use the password reset link option instead.",
            code: "password_reset_admin_unavailable",
            requestId: req.requestId
          });
          return;
        }
        throw updateErr;
      }
      res.json({
        reset: true,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Unable to reset password.",
        requestId: req.requestId
      });
    }
  }
);

// server/vercelEntry.ts
function sanitizeCsvCell(value) {
  if (value === null || value === void 0) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
function createLightweightVercelApiApp() {
  const app = express();
  app.set("trust proxy", 1);
  const jsonParser = express.json({
    limit: "1mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    }
  });
  app.use((req, res, next) => {
    if (req.body && typeof req.body === "object" && Object.keys(req.body).length > 0) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });
  app.use(attachRequestContext);
  const api = express.Router();
  api.use(otpRouter);
  api.get("/health", (req, res) => {
    res.json({
      status: "ok",
      service: "multibranch-pos-saas-api",
      runtime: "vercel-serverless",
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      requestId: req.requestId
    });
  });
  api.post("/auth/verify", requireFirebaseAuth, (req, res) => {
    res.json({
      verified: true,
      user: req.authUser,
      requestId: req.requestId
    });
  });
  api.post(
    "/pos/verify-checkout",
    requireFirebaseAuth,
    (req, res) => {
      const parsed = CheckoutVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid checkout payload.",
          issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
          requestId: req.requestId
        });
        return;
      }
      const {
        items,
        orderDiscountMinor,
        loyaltyDiscountMinor,
        storeCreditUsedMinor,
        allowCreditSale,
        defaultTaxRateBps,
        taxIncludedInPrice,
        payments
      } = parsed.data;
      const totals = calculateOrderTotals(
        items,
        orderDiscountMinor,
        defaultTaxRateBps,
        Boolean(taxIncludedInPrice)
      );
      const totalPaidMinor = payments.reduce((sum, p) => sum + p.amountMinor, 0);
      const paymentStoreCreditMinor = payments.filter((p) => p.method === "store_credit").reduce((sum, p) => sum + p.amountMinor, 0);
      const extraStoreCreditMinor = paymentStoreCreditMinor > 0 ? 0 : storeCreditUsedMinor || 0;
      const totalSettledMinor = totalPaidMinor + (loyaltyDiscountMinor || 0) + extraStoreCreditMinor;
      if (!allowCreditSale && totalSettledMinor < totals.totalMinor) {
        res.status(422).json({
          error: "Total payment tendered is less than the calculated grand total.",
          totals,
          totalPaidMinor: totalSettledMinor,
          requestId: req.requestId
        });
        return;
      }
      const now = /* @__PURE__ */ new Date();
      const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
        now.getDate()
      ).padStart(2, "0")}`;
      const randomSuffix = crypto5.randomBytes(3).toString("hex").toUpperCase();
      const transactionNumber = `TXN-${datePart}-${randomSuffix}`;
      const changeMinor = Math.max(0, totalSettledMinor - totals.totalMinor);
      const creditBalanceMinor = allowCreditSale ? Math.max(0, totals.totalMinor - totalSettledMinor) : 0;
      res.json({
        verified: true,
        transactionNumber,
        totals,
        totalPaidMinor: totalSettledMinor,
        creditBalanceMinor,
        changeMinor,
        paymentIntegrationNote: "Cash payments settle immediately; Mobile Money, Card, Bank Transfer, Store Credit, and Customer Credit are logged on the ledger.",
        requestId: req.requestId
      });
    }
  );
  api.post(
    "/reports/export-csv",
    requireFirebaseAuth,
    (req, res) => {
      const parsed = CsvExportSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid export dataset.",
          requestId: req.requestId
        });
        return;
      }
      const { filename, headers, rows } = parsed.data;
      const lines = [
        headers.map(sanitizeCsvCell).join(","),
        ...rows.map((row) => row.map(sanitizeCsvCell).join(","))
      ];
      const csv = lines.join("\r\n");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}.csv"`);
      res.send(csv);
    }
  );
  api.post(
    "/invitations/send-email",
    requireFirebaseAuth,
    async (req, res) => {
      const parsed = InvitationEmailSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid invitation email payload.",
          requestId: req.requestId
        });
        return;
      }
      const {
        recipientEmail,
        recipientName,
        organizationName,
        roleName,
        branchSummary,
        inviteUrl
      } = parsed.data;
      let parsedUrl;
      try {
        parsedUrl = new URL(inviteUrl);
        if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
          res.status(400).json({ error: "Invalid invite URL protocol.", requestId: req.requestId });
          return;
        }
      } catch {
        res.status(400).json({ error: "Invalid invite URL.", requestId: req.requestId });
        return;
      }
      if (!isEmailProviderConfigured()) {
        res.json({
          emailed: false,
          reason: "email_provider_not_configured",
          requestId: req.requestId
        });
        return;
      }
      try {
        const safeUrl = parsedUrl.toString();
        const emailContent = buildStaffInvitationEmail({
          recipientEmail,
          recipientName,
          organizationName,
          roleName,
          branchSummary,
          inviteUrl: safeUrl
        });
        const delivery = await sendEmail({
          to: recipientEmail,
          subject: emailContent.subject,
          html: emailContent.html,
          text: emailContent.text,
          fromName: organizationName
        });
        res.json({
          emailed: delivery.emailed,
          provider: delivery.provider,
          reason: delivery.emailed ? void 0 : delivery.reason || "Email provider failed.",
          requestId: req.requestId
        });
      } catch (err) {
        res.json({
          emailed: false,
          reason: err instanceof Error ? err.message : "Unable to reach email provider.",
          requestId: req.requestId
        });
      }
    }
  );
  api.get("/system/architecture", requireFirebaseAuth, (req, res) => {
    const allowedEmails = (process.env.PLATFORM_ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
    const callerEmail = (req.authUser?.email || "").trim().toLowerCase();
    if (!callerEmail || !req.authUser?.emailVerified || !allowedEmails.includes(callerEmail)) {
      res.status(403).json({
        error: "Platform Super Admin access required.",
        requestId: req.requestId
      });
      return;
    }
    const emailConfigured = isEmailProviderConfigured();
    const paystackConfigured = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
    const whatsappCloudConfigured = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
    );
    const webhookSigningConfigured = Boolean(process.env.WEBHOOK_SIGNING_SECRET?.trim());
    const dedicatedMode = process.env.DEPLOYMENT_MODE?.trim().toLowerCase() === "dedicated";
    res.json({
      requestId: req.requestId,
      architecture: {
        database: "Managed Cloud Database (Multi-Tenant Isolation + Security Rules)",
        authentication: "Managed Identity Authentication (Verified tokens + RBAC Middleware)",
        monetaryModel: "Integer minor currency units (GHS / GH\u20B5 pesewas)",
        stages: [
          { stage: 1, name: "Multi-Tenant Schema, Firestore Security Rules & Entitlement Engine", status: "completed" },
          { stage: 2, name: "Backend Tenant Verification, Feature Enforcement & POS Terminals", status: "completed" },
          { stage: 3, name: "Self-Service Tenant Onboarding & UI Entitlement Gating", status: "completed" },
          { stage: 4, name: "Paystack & Ghanaian Mobile Money Subscription Billing", status: "completed" },
          { stage: 5, name: "Platform Super Admin Dashboard & Dedicated Deployment Config", status: "completed" }
        ],
        services: [
          { key: "database", name: "Cloud Firestore Multi-Tenant Database", active: true, detail: "Tenant isolation & security rules ready" },
          { key: "auth", name: "Firebase Auth & RBAC Middleware", active: true, detail: "Verified identity tokens active" },
          { key: "customer_display", name: "Live Customer Display Relay", active: true, detail: "Branch-locked realtime sync ready" },
          { key: "email", name: "Email / SMTP & OTP Delivery", active: emailConfigured, detail: emailConfigured ? "SMTP / Resend configured" : "Optional \u2014 not configured on server" },
          { key: "paystack", name: "Paystack & MoMo Billing", active: paystackConfigured, detail: paystackConfigured ? "Server secret key configured" : "Optional \u2014 not configured on server" },
          { key: "whatsapp_cloud", name: "Meta WhatsApp Cloud API", active: whatsappCloudConfigured, detail: whatsappCloudConfigured ? "Global Cloud API keys configured" : "Optional \u2014 uses wa.me links unless configured" },
          { key: "webhooks", name: "ERP Webhook HMAC Signing", active: webhookSigningConfigured, detail: webhookSigningConfigured ? "Signing secret configured" : "Optional \u2014 unsigned unless secret is set" },
          { key: "dedicated", name: "Dedicated Single-Tenant Mode", active: dedicatedMode, detail: dedicatedMode ? "Running in dedicated tenant mode" : "Running in shared multi-tenant SaaS mode" }
        ]
      }
    });
  });
  api.get("/system/deployment-mode", (req, res) => {
    const mode = process.env.DEPLOYMENT_MODE?.trim().toLowerCase() === "dedicated" ? "dedicated" : "shared";
    const dedicatedTenantId = process.env.DEDICATED_TENANT_ID?.trim() || null;
    res.json({
      deploymentMode: mode,
      dedicatedTenantId,
      paystackConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY?.trim()),
      emailConfigured: isEmailProviderConfigured(),
      requestId: req.requestId
    });
  });
  api.use(
    [
      "/platform",
      "/platform-admin",
      "/tenants",
      "/entitlements",
      "/terminals",
      "/saas",
      "/billing",
      "/extensions",
      "/integrations",
      "/public/shop",
      "/pos/terminal-heartbeat",
      "/pos/terminal-status"
    ],
    (req, res) => {
      res.status(503).json({
        error: "Server-side database permissions are not enabled on this deployment yet.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
    }
  );
  app.use("/api", apiRateLimiter, api);
  app.use("/api", (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`
    });
  });
  app.use(
    (err, req, res, _next) => {
      const status = typeof err === "object" && err !== null && "status" in err && typeof err.status === "number" ? err.status : 500;
      const message = err instanceof Error && err.message ? err.message : "Unexpected server error.";
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: message,
        requestId: req.requestId
      });
    }
  );
  return app;
}
var cachedApp = null;
function getVercelApp() {
  if (!cachedApp) {
    cachedApp = createLightweightVercelApiApp();
  }
  return cachedApp;
}
async function vercelHandler(req, res) {
  try {
    const app = getVercelApp();
    await new Promise((resolve, reject) => {
      res.once("finish", resolve);
      res.once("close", resolve);
      app(req, res, (err) => {
        if (err) {
          reject(err);
          return;
        }
        if (!res.writableEnded && !res.headersSent) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "API route not found." }));
        }
        resolve();
      });
    });
  } catch (err) {
    console.error("Vercel API handler error:", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: err instanceof Error && err.message ? err.message : "Unexpected serverless handler error.",
          code: "vercel_handler_error"
        })
      );
    }
  }
}
export {
  vercelHandler as default
};
