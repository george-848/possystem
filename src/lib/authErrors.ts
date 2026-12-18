const AUTH_ERROR_MAP: Record<string, string> = {
  'auth/popup-blocked':
    'Allow popups in your browser for this site to continue with Google.',
  'auth/unauthorized-domain':
    'Google sign-in is not authorized for this web address yet. Contact your workspace administrator.',
  'auth/operation-not-allowed':
    'This sign-in method is currently disabled for this workspace. Contact your administrator.',
  'auth/account-exists-with-different-credential':
    'An account already exists with this email using a different sign-in method. Sign in with your email and password instead.',
  'auth/credential-already-in-use':
    'That Google account is already linked to another user profile.',
  'auth/network-request-failed':
    'Network connection issue while contacting the authentication service. Check your internet and try again.',
  'auth/internal-error':
    'Authentication service encountered a temporary error. Please try again.',
  'auth/user-disabled':
    'This account has been disabled by an administrator.',
  'auth/invalid-credential':
    'Invalid work email or password. Ask your administrator if you need a reset.',
  'auth/wrong-password':
    'Invalid work email or password. Ask your administrator if you need a reset.',
  'auth/user-not-found':
    'Invalid work email or password. Ask your administrator if you need a reset.',
  'auth/email-already-in-use':
    'An account with this email already exists. Switch to Sign In above.',
  'auth/weak-password':
    'Password is too weak. Use at least 8 characters.',
  'auth/invalid-email':
    'Enter a valid email address.',
  'auth/too-many-requests':
    'Too many failed attempts. Wait a few minutes or reset your password.',
  'auth/requires-recent-login':
    'For your security, please sign in again to complete this action.',
  'auth/expired-action-code':
    'This link has expired. Request a new one and try again.',
  'auth/invalid-action-code':
    'This verification link is invalid or has already been used.',
};

export function extractAuthErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: unknown }).code || '');
  }
  return '';
}

export function sanitizeServiceBrandText(message: string): string {
  return message
    .replace(/^Firebase:\s*/i, '')
    .replace(/\s*\(auth\/[a-z0-9-]+\)\.?$/i, '')
    .replace(/Firebase Authentication/gi, 'the authentication service')
    .replace(/Firebase Console/gi, 'authentication settings')
    .replace(/\bFirebase\b/gi, 'authentication service')
    .replace(/\bFirestore\b/gi, 'cloud database')
    .trim();
}

export function formatAuthErrorMessage(error: unknown, fallback: string): string {
  const code = extractAuthErrorCode(error);
  if (code && AUTH_ERROR_MAP[code]) {
    return AUTH_ERROR_MAP[code];
  }
  if (error instanceof Error && error.message.trim()) {
    const cleaned = sanitizeServiceBrandText(error.message);
    if (cleaned && cleaned !== 'Error') {
      return cleaned;
    }
  }
  return fallback;
}
