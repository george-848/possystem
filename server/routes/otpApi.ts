import { type NextFunction, Router, type Response } from 'express';
import {
  adminDb,
  isAdminFirestorePermissionError,
  isAdminFirestoreUnavailable,
  isConfiguredPlatformAdminEmail,
  withAdminTimeout,
} from '../lib/firebaseAdmin.ts';
import { getSafeAdminAuth } from '../lib/firebaseTokenVerifier.ts';
import {
  buildLoginOtpEmail,
  buildPasswordResetOtpEmail,
  isEmailProviderConfigured,
  sendEmail,
} from '../lib/mailer.ts';
import {
  clearOtpChallenge,
  grantTrustedDevice,
  isTrustedDeviceActive,
  issueOtpChallenge,
  maskEmailAddress,
  type OtpScope,
  verifyOtpChallenge,
} from '../lib/otpService.ts';
import { type AuthenticatedRequest, requireFirebaseAuth } from '../middleware/requestAuth.ts';
import {
  GoogleOtpSendSchema,
  GoogleOtpStatusSchema,
  GoogleOtpVerifySchema,
  PasswordResetOtpConfirmSchema,
  PasswordResetOtpSendSchema,
} from '../validation/schemas.ts';

export const otpRouter = Router();

const AUTH_OTP_WINDOW_MS = 10 * 60 * 1000;
const AUTH_OTP_MAX_ATTEMPTS = 25;
const authOtpBuckets = new Map<string, { count: number; resetAt: number }>();

function authOtpRateLimiter(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const key = `${req.ip || 'unknown'}:${req.path}`;
  const now = Date.now();
  if (authOtpBuckets.size > 1000) {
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
      error: 'Too many verification attempts. Please wait a few minutes before trying again.',
      code: 'rate_limited',
      requestId: req.requestId,
    });
    return;
  }
  existing.count += 1;
  next();
}

function isFirebaseAuthIamError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { code?: unknown; message?: unknown };
  const code = String(anyErr.code || '').toLowerCase();
  const msg = String(anyErr.message || '').toLowerCase();
  return (
    code.includes('insufficient-permission') ||
    code.includes('permission-denied') ||
    code.includes('invalid-credential') ||
    msg.includes('insufficient permission') ||
    msg.includes('permission_denied') ||
    msg.includes('could not load the default credentials') ||
    msg.includes('default credentials') ||
    msg.includes('access token') ||
    msg.includes('metadata')
  );
}

type EmailAccountKind = 'owner_admin' | 'signup' | 'staff';

async function resolveEmailPasswordOtpRequirement(params: {
  uid: string;
  email?: string;
  hintKind?: EmailAccountKind;
}): Promise<{ otpEligible: boolean; accountKind: EmailAccountKind }> {
  if (isConfiguredPlatformAdminEmail(params.email)) {
    return { otpEligible: true, accountKind: 'owner_admin' };
  }

  if (adminDb && !isAdminFirestoreUnavailable()) {
    try {
      const [userSnap, ownedOrgSnap] = await Promise.all([
        withAdminTimeout(adminDb.collection('users').doc(params.uid).get(), 2000),
        withAdminTimeout(
          adminDb.collection('organizations').where('ownerUid', '==', params.uid).limit(1).get(),
          2000
        ),
      ]);

      if (!ownedOrgSnap.empty) {
        return { otpEligible: true, accountKind: 'owner_admin' };
      }

      if (!userSnap.exists) {
        return { otpEligible: true, accountKind: 'signup' };
      }

      const userData = userSnap.data() as {
        organizationId?: string;
        roleId?: string;
        createdByAdmin?: boolean;
      };

      if (userData.createdByAdmin === true) {
        return { otpEligible: false, accountKind: 'staff' };
      }

      const roleId = typeof userData.roleId === 'string' ? userData.roleId : '';
      const orgId = typeof userData.organizationId === 'string' ? userData.organizationId : '';

      const [roleSnap, membershipSnap] = await Promise.all([
        roleId
          ? withAdminTimeout(adminDb.collection('roles').doc(roleId).get(), 2000)
          : Promise.resolve(null),
        orgId
          ? withAdminTimeout(
              adminDb.collection('tenantMemberships').doc(`${orgId}_${params.uid}`).get(),
              2000
            )
          : Promise.resolve(null),
      ]);

      const membershipData = membershipSnap?.exists
        ? (membershipSnap.data() as { isOwner?: boolean; status?: string })
        : null;
      if (membershipData?.isOwner === true && membershipData?.status === 'active') {
        return { otpEligible: true, accountKind: 'owner_admin' };
      }

      const roleScope = roleSnap?.exists
        ? (roleSnap.data() as { scope?: string }).scope
        : undefined;
      if (roleScope === 'organization' || roleId.endsWith('_role_super_admin')) {
        return { otpEligible: true, accountKind: 'owner_admin' };
      }

      return { otpEligible: false, accountKind: 'staff' };
    } catch (err) {
      if (!isAdminFirestorePermissionError(err)) {
        throw err;
      }
    }
  }

  if (params.hintKind === 'staff') {
    return { otpEligible: false, accountKind: 'staff' };
  }
  return {
    otpEligible: true,
    accountKind: params.hintKind === 'signup' ? 'signup' : 'owner_admin',
  };
}

function getLoginOtpScopeForProvider(provider: string): OtpScope | null {
  if (provider === 'google.com') return 'google_auth';
  if (provider === 'password') return 'email_auth';
  return null;
}

async function handleLoginOtpStatus(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const parsed = GoogleOtpStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid device verification check payload.',
      requestId: req.requestId,
    });
    return;
  }

  const provider = req.authUser?.signInProvider || 'unknown';
  const emailConfigured = isEmailProviderConfigured();
  const maskedEmail = req.authUser?.email
    ? maskEmailAddress(req.authUser.email)
    : undefined;

  if (provider !== 'google.com' && provider !== 'password') {
    res.json({
      otpRequired: false,
      trusted: true,
      trustedUntil: null,
      provider,
      maskedEmail,
      emailConfigured,
      requestId: req.requestId,
    });
    return;
  }

  try {
    let resolvedKind: 'google' | EmailAccountKind = 'google';
    if (provider === 'password') {
      const requirement = await resolveEmailPasswordOtpRequirement({
        uid: req.authUser!.uid,
        email: req.authUser?.email,
        hintKind: parsed.data.accountKind,
      });
      resolvedKind = requirement.accountKind;
      if (!requirement.otpEligible) {
        res.json({
          otpRequired: false,
          trusted: true,
          trustedUntil: null,
          provider,
          accountKind: 'staff',
          maskedEmail,
          emailConfigured,
          requestId: req.requestId,
        });
        return;
      }
    }

    const trust = await isTrustedDeviceActive({
      uid: req.authUser!.uid,
      deviceId: parsed.data.deviceId,
      trustProof: parsed.data.trustProof,
    });
    res.json({
      otpRequired: !trust.trusted,
      trusted: trust.trusted,
      trustedUntil: trust.trustedUntil,
      provider,
      accountKind: resolvedKind,
      maskedEmail,
      emailConfigured,
      requestId: req.requestId,
    });
  } catch {
    res.status(500).json({
      error: 'Unable to check trusted device status.',
      requestId: req.requestId,
    });
  }
}

async function handleLoginOtpSend(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const parsed = GoogleOtpSendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid OTP request payload.',
      requestId: req.requestId,
    });
    return;
  }

  const provider = req.authUser?.signInProvider || '';
  const scope = getLoginOtpScopeForProvider(provider);
  if (!scope) {
    res.status(400).json({
      error: 'Email OTP verification applies only to Google or Admin/Owner email authentication.',
      requestId: req.requestId,
    });
    return;
  }

  const recipientEmail = req.authUser?.email?.trim();
  if (!recipientEmail) {
    res.status(400).json({
      error: 'No email address is associated with this account.',
      requestId: req.requestId,
    });
    return;
  }

  if (!isEmailProviderConfigured()) {
    res.status(503).json({
      error:
        'Email verification delivery is not configured on the server yet. Contact your administrator.',
      code: 'email_provider_not_configured',
      requestId: req.requestId,
    });
    return;
  }

  try {
    const challenge = await issueOtpChallenge({
      scope,
      subjectKey: req.authUser!.uid,
      email: recipientEmail,
    });

    if (!challenge.allowed) {
      res.status(429).json({
        error: `Please wait ${challenge.retryAfterSeconds}s before requesting a new verification code.`,
        code: 'otp_cooldown',
        retryAfterSeconds: challenge.retryAfterSeconds,
        requestId: req.requestId,
      });
      return;
    }

    const emailContent = buildLoginOtpEmail({
      recipientEmail,
      code: challenge.code,
      expiresInMinutes: challenge.expiresInMinutes,
      purpose: parsed.data.purpose,
      provider: provider === 'password' ? 'email' : 'google',
    });

    const sendResult = await sendEmail({
      to: recipientEmail,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
      fromName: 'SkymaxPOS',
    });

    if (!sendResult.emailed) {
      await clearOtpChallenge(scope, req.authUser!.uid);
      res.status(502).json({
        error: sendResult.reason || 'Failed to deliver verification email via SMTP.',
        code: 'email_delivery_failed',
        requestId: req.requestId,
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
      requestId: req.requestId,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to send verification code.',
      requestId: req.requestId,
    });
  }
}

async function handleLoginOtpVerify(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const parsed = GoogleOtpVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit verification code.',
      requestId: req.requestId,
    });
    return;
  }

  const provider = req.authUser?.signInProvider || '';
  const scope = getLoginOtpScopeForProvider(provider);
  if (!scope) {
    res.status(400).json({
      error: 'Email OTP verification applies only to Google or Admin/Owner email authentication.',
      requestId: req.requestId,
    });
    return;
  }

  try {
    const verification = await verifyOtpChallenge({
      scope,
      subjectKey: req.authUser!.uid,
      code: parsed.data.code,
      challengeToken: parsed.data.challengeToken,
    });

    if (!verification.ok) {
      res.status(verification.code === 'too_many_attempts' ? 429 : 400).json({
        error: verification.message,
        code: verification.code,
        attemptsRemaining: verification.attemptsRemaining,
        requestId: req.requestId,
      });
      return;
    }

    const trust = await grantTrustedDevice({
      uid: req.authUser!.uid,
      deviceId: parsed.data.deviceId,
    });

    res.json({
      verified: true,
      trusted: true,
      trustedUntil: trust.trustedUntil,
      trustProof: trust.trustProof,
      requestId: req.requestId,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to verify verification code.',
      requestId: req.requestId,
    });
  }
}

otpRouter.post('/auth/google-otp/status', requireFirebaseAuth, handleLoginOtpStatus);
otpRouter.post('/auth/login-otp/status', requireFirebaseAuth, handleLoginOtpStatus);

otpRouter.post(
  '/auth/google-otp/send',
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpSend
);
otpRouter.post(
  '/auth/login-otp/send',
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpSend
);

otpRouter.post(
  '/auth/google-otp/verify',
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpVerify
);
otpRouter.post(
  '/auth/login-otp/verify',
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpVerify
);

otpRouter.post(
  '/auth/password-reset/send',
  authOtpRateLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = PasswordResetOtpSendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Enter a valid email address.',
        requestId: req.requestId,
      });
      return;
    }

    if (!isEmailProviderConfigured()) {
      res.status(503).json({
        error:
          'Email delivery is not configured on the server yet. Use the password reset link option below instead.',
        code: 'email_provider_not_configured',
        requestId: req.requestId,
      });
      return;
    }

    const adminAuth = await getSafeAdminAuth();
    if (!adminAuth) {
      res.status(503).json({
        error:
          'Instant OTP password reset is not enabled on this deployment. Use the password reset link option below instead.',
        code: 'password_reset_admin_unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const maskedEmail = maskEmailAddress(normalizedEmail);

    try {
      try {
        await adminAuth.getUserByEmail(normalizedEmail);
      } catch (lookupErr) {
        const errCode =
          typeof lookupErr === 'object' && lookupErr !== null && 'code' in lookupErr
            ? String((lookupErr as { code?: unknown }).code)
            : '';
        if (errCode === 'auth/user-not-found') {
          // Do not reveal whether the email exists.
          res.json({
            sent: true,
            expiresInMinutes: 10,
            cooldownSeconds: 60,
            maskedEmail,
            requestId: req.requestId,
          });
          return;
        }
        if (isFirebaseAuthIamError(lookupErr)) {
          res.status(503).json({
            error:
              'Instant OTP password reset is not enabled on this deployment. Use the password reset link option below instead.',
            code: 'password_reset_admin_unavailable',
            requestId: req.requestId,
          });
          return;
        }
        throw lookupErr;
      }

      const challenge = await issueOtpChallenge({
        scope: 'password_reset',
        subjectKey: normalizedEmail,
        email: normalizedEmail,
      });

      if (!challenge.allowed) {
        res.status(429).json({
          error: `Please wait ${challenge.retryAfterSeconds}s before requesting another reset code.`,
          code: 'otp_cooldown',
          retryAfterSeconds: challenge.retryAfterSeconds,
          requestId: req.requestId,
        });
        return;
      }

      const emailContent = buildPasswordResetOtpEmail({
        recipientEmail: normalizedEmail,
        code: challenge.code,
        expiresInMinutes: challenge.expiresInMinutes,
      });

      const sendResult = await sendEmail({
        to: normalizedEmail,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
        fromName: 'SkymaxPOS',
      });

      if (!sendResult.emailed) {
        await clearOtpChallenge('password_reset', normalizedEmail);
        res.status(502).json({
          error: sendResult.reason || 'Failed to send password reset code via SMTP.',
          code: 'email_delivery_failed',
          requestId: req.requestId,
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
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to process password reset request.',
        requestId: req.requestId,
      });
    }
  }
);

otpRouter.post(
  '/auth/password-reset/confirm',
  authOtpRateLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = PasswordResetOtpConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Check your verification code and new password.',
        requestId: req.requestId,
      });
      return;
    }

    const adminAuth = await getSafeAdminAuth();
    if (!adminAuth) {
      res.status(503).json({
        error:
          'Instant OTP password reset is not enabled on this deployment. Use the password reset link option instead.',
        code: 'password_reset_admin_unavailable',
        requestId: req.requestId,
      });
      return;
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();

    try {
      let userRecord;
      try {
        userRecord = await adminAuth.getUserByEmail(normalizedEmail);
      } catch (lookupErr) {
        const errCode =
          typeof lookupErr === 'object' && lookupErr !== null && 'code' in lookupErr
            ? String((lookupErr as { code?: unknown }).code)
            : '';
        if (errCode === 'auth/user-not-found') {
          res.status(400).json({
            error: 'Verification code is invalid or expired.',
            code: 'invalid_code',
            requestId: req.requestId,
          });
          return;
        }
        if (isFirebaseAuthIamError(lookupErr)) {
          res.status(503).json({
            error:
              'Instant OTP password reset is not enabled on this deployment. Use the password reset link option instead.',
            code: 'password_reset_admin_unavailable',
            requestId: req.requestId,
          });
          return;
        }
        throw lookupErr;
      }

      const verification = await verifyOtpChallenge({
        scope: 'password_reset',
        subjectKey: normalizedEmail,
        code: parsed.data.code,
        challengeToken: parsed.data.challengeToken,
      });

      if (!verification.ok) {
        res.status(verification.code === 'too_many_attempts' ? 429 : 400).json({
          error: verification.message,
          code: verification.code,
          attemptsRemaining: verification.attemptsRemaining,
          requestId: req.requestId,
        });
        return;
      }

      try {
        await adminAuth.updateUser(userRecord.uid, {
          password: parsed.data.newPassword,
        });
      } catch (updateErr) {
        if (isFirebaseAuthIamError(updateErr)) {
          res.status(503).json({
            error:
              'Direct password update is not enabled on this deployment. Use the password reset link option instead.',
            code: 'password_reset_admin_unavailable',
            requestId: req.requestId,
          });
          return;
        }
        throw updateErr;
      }

      res.json({
        reset: true,
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to reset password.',
        requestId: req.requestId,
      });
    }
  }
);
