import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  auth,
  authorizeGmailAccess,
  db,
  getGmailAccessToken,
  googleProvider,
  handleFirestoreError,
  OperationType,
  setGmailAccessToken,
  subscribeGmailToken,
} from '../lib/firebase';
import {
  canAccessBranch as checkBranchAccess,
  hasUserPermission,
  resolveEffectivePermissions,
} from '../lib/permissions';
import {
  checkGoogleOtpStatus,
  getOrCreateTrustedDeviceId,
  getStoredTrustProof,
  saveStoredTrustProof,
  sendGoogleOtpCode,
  verifyGoogleOtpCode,
} from '../lib/otpAuthClient';
import { apiRequest } from '../services/auditService';
import {
  claimInvitationForCurrentUser,
  recordUserLastLogin,
} from '../services/rbacService';
import { reportTerminalSignedOut } from '../services/terminalPresenceService';
import type {
  Branch,
  Invitation,
  Organization,
  Role,
  SystemSettings,
  UserProfile,
} from '../types/pos';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  authReady: boolean;
  loadingProfile: boolean;
  loadingRole: boolean;
  userProfile: UserProfile | null;
  userRole: Role | null;
  organization: Organization | null;
  systemSettings: SystemSettings | null;
  branches: Branch[];
  authorizedBranches: Branch[];
  activeBranchId: string;
  activeBranch: Branch | null;
  setActiveBranchId: (branchId: string) => Promise<void>;
  pendingInvitation: Invitation | null;
  hasExistingRegistration: boolean;
  needsOrgSetup: boolean;
  isBootstrapEmail: boolean;
  isSuperAdmin: boolean;
  effectivePermissions: Set<string>;
  hasPermission: (perm: string) => boolean;
  canAccessBranch: (branchId: string) => boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, fullName: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  acceptPendingInvitation: () => Promise<void>;
  authProvider: string | null;
  googleOtpChecking: boolean;
  googleOtpRequired: boolean;
  googleOtpEmailConfigured: boolean;
  googleOtpMaskedEmail: string;
  googleOtpTrustedUntil: number | null;
  sendGoogleOtp: (
    purpose?: 'signin' | 'signup'
  ) => Promise<{ cooldownSeconds: number; maskedEmail: string; expiresInMinutes: number }>;
  verifyGoogleOtp: (code: string) => Promise<{ trustedUntil: number }>;
  recheckGoogleOtpStatus: () => Promise<void>;
  gmailConnected: boolean;
  connectGmail: () => Promise<string>;
  getGmailToken: () => string | null;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const BOOTSTRAP_EMAIL = 'appiahkubi848@gmail.com';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authUserVersion, setAuthUserVersion] = useState(0);
  const [authReady, setAuthReady] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [loadingRole, setLoadingRole] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [userRole, setUserRole] = useState<Role | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [systemSettings, setSystemSettings] = useState<SystemSettings | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [activeBranchId, setActiveBranchState] = useState<string>('');
  const [pendingInvitation, setPendingInvitation] = useState<Invitation | null>(null);
  const [hasExistingOrgOrMembership, setHasExistingOrgOrMembership] = useState(false);
  const [needsOrgSetup, setNeedsOrgSetup] = useState(false);
  const loginLoggedUidRef = useRef<string | null>(null);
  const userRoleRef = useRef<Role | null>(null);
  userRoleRef.current = userRole;
  const [gmailConnected, setGmailConnected] = useState(false);
  const [authProvider, setAuthProvider] = useState<string | null>(null);
  const [googleOtpChecking, setGoogleOtpChecking] = useState(false);
  const [googleOtpRequired, setGoogleOtpRequired] = useState(false);
  const [googleOtpEmailConfigured, setGoogleOtpEmailConfigured] = useState(true);
  const [googleOtpMaskedEmail, setGoogleOtpMaskedEmail] = useState('');
  const [googleOtpTrustedUntil, setGoogleOtpTrustedUntil] = useState<number | null>(null);
  const googleChallengeTokenRef = useRef<string | undefined>(undefined);
  const evaluatedPasswordOtpKeyRef = useRef<string | null>(null);
  const [passwordOtpTrigger, setPasswordOtpTrigger] = useState(0);

  useEffect(() => {
    return subscribeGmailToken(setGmailConnected);
  }, []);

  const evaluateGoogleOtpStatus = useCallback(async (user: FirebaseUser | null) => {
    if (!user) {
      setAuthProvider(null);
      setGoogleOtpChecking(false);
      setGoogleOtpRequired(false);
      setGoogleOtpMaskedEmail('');
      setGoogleOtpTrustedUntil(null);
      googleChallengeTokenRef.current = undefined;
      evaluatedPasswordOtpKeyRef.current = null;
      return;
    }

    setGoogleOtpChecking(true);
    try {
      const tokenResult = await user.getIdTokenResult();
      const provider = tokenResult.signInProvider || '';
      setAuthProvider(provider || null);

      // Email/Password logins evaluate OTP after userProfile/role load so admin-created staff skip OTP
      if (provider === 'password') {
        return;
      }

      if (provider !== 'google.com') {
        setGoogleOtpRequired(false);
        setGoogleOtpChecking(false);
        return;
      }

      const storedTrust = getStoredTrustProof(user.uid);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        // Never lock out an offline POS session that is already trusted locally
        setGoogleOtpRequired(false);
        setGoogleOtpTrustedUntil(storedTrust?.expiresAtMs ?? null);
        setGoogleOtpChecking(false);
        return;
      }

      const deviceId = getOrCreateTrustedDeviceId();
      const status = await checkGoogleOtpStatus(
        tokenResult.token,
        deviceId,
        storedTrust?.trustProof
      );
      setGoogleOtpEmailConfigured(status.emailConfigured);
      setGoogleOtpMaskedEmail(status.maskedEmail || user.email || '');
      setGoogleOtpTrustedUntil(status.trustedUntil);
      setGoogleOtpRequired(Boolean(status.otpRequired));
      setGoogleOtpChecking(false);
    } catch {
      const isGoogleUser = user.providerData.some((p) => p.providerId === 'google.com');
      const storedTrust = getStoredTrustProof(user.uid);
      if (!isGoogleUser || storedTrust) {
        setGoogleOtpRequired(false);
        setGoogleOtpTrustedUntil(storedTrust?.expiresAtMs ?? null);
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setGoogleOtpRequired(false);
      } else {
        setGoogleOtpRequired(true);
        setGoogleOtpMaskedEmail(user.email || '');
      }
      setGoogleOtpChecking(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthUserVersion((v) => v + 1);
      setAuthReady(true);
      if (!user) {
        setUserProfile(null);
        setUserRole(null);
        setOrganization(null);
        setSystemSettings(null);
        setBranches([]);
        setActiveBranchState('');
        setPendingInvitation(null);
        setHasExistingOrgOrMembership(false);
        setNeedsOrgSetup(false);
        setLoadingProfile(false);
        setLoadingRole(false);
        setAuthProvider(null);
        setGoogleOtpChecking(false);
        setGoogleOtpRequired(false);
        setGoogleOtpMaskedEmail('');
        setGoogleOtpTrustedUntil(null);
        googleChallengeTokenRef.current = undefined;
        evaluatedPasswordOtpKeyRef.current = null;
        loginLoggedUidRef.current = null;
        return;
      }
      setLoadingProfile(true);
      setGoogleOtpChecking(true);
      void evaluateGoogleOtpStatus(user);
      void apiRequest('/api/auth/verify', { method: 'POST' }).catch(() => {});
    });
    return () => unsub();
  }, [evaluateGoogleOtpStatus]);

  // Listen to user profile document (wait for server confirmation when online so stale IndexedDB cache never queries the wrong org)
  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    const path = `users/${firebaseUser.uid}`;
    let cancelled = false;
    let offlineCacheTimer: ReturnType<typeof setTimeout> | null = null;

    const processProfileSnapshot = async (snap: import('firebase/firestore').DocumentSnapshot) => {
      if (cancelled) return;
      if (snap.exists()) {
        const profile = snap.data() as UserProfile;
        setUserProfile((prev) => {
          if (
            prev &&
            prev.uid === profile.uid &&
            prev.organizationId === profile.organizationId &&
            prev.roleId === profile.roleId &&
            prev.accountStatus === profile.accountStatus &&
            prev.defaultBranchId === profile.defaultBranchId &&
            prev.fullName === profile.fullName &&
            JSON.stringify(prev.branchIds) === JSON.stringify(profile.branchIds) &&
            JSON.stringify(prev.grantedPermissions) === JSON.stringify(profile.grantedPermissions) &&
            JSON.stringify(prev.deniedPermissions) === JSON.stringify(profile.deniedPermissions)
          ) {
            return prev;
          }
          return profile;
        });
        setPendingInvitation(null);
        setHasExistingOrgOrMembership(true);
        setNeedsOrgSetup(false);
        if (profile.accountStatus === 'active') {
          setLoadingRole((prev) => prev || !userRoleRef.current);
        } else {
          setLoadingRole(false);
        }
        setLoadingProfile(false);

        if (profile.accountStatus === 'active' && loginLoggedUidRef.current !== profile.uid) {
          loginLoggedUidRef.current = profile.uid;
          void recordUserLastLogin(
            profile.uid,
            profile.organizationId,
            profile.defaultBranchId
          );
        }
        return;
      }

      // No user profile yet -> check pending invitation & whether this account already owns/belongs to an org
      setUserProfile(null);
      try {
        const emailLower = (firebaseUser.email || '').toLowerCase();
        if (emailLower && firebaseUser.emailVerified) {
          let matchedInvitation: Invitation | null = null;
          const invSnap = await getDocs(
            query(
              collection(db, 'invitations'),
              where('email', '==', emailLower),
              where('status', '==', 'pending')
            )
          ).catch((err) => {
            console.warn('Invitation query failed:', err);
            return null;
          });
          if (cancelled) return;
          if (invSnap && !invSnap.empty) {
            matchedInvitation = invSnap.docs[0].data() as Invitation;
          } else {
            const inviteParam = new URLSearchParams(window.location.search).get('invite')?.trim();
            if (inviteParam) {
              const directInvSnap = await getDoc(doc(db, 'invitations', inviteParam)).catch(() => null);
              if (cancelled) return;
              if (directInvSnap?.exists()) {
                const invData = directInvSnap.data() as Invitation;
                if (invData.status === 'pending' && invData.email.toLowerCase() === emailLower) {
                  matchedInvitation = invData;
                }
              }
            }
          }
          if (matchedInvitation) {
            setPendingInvitation(matchedInvitation);
            setHasExistingOrgOrMembership(false);
            setNeedsOrgSetup(false);
            setLoadingProfile(false);
            return;
          }
        }

        const [ownedOrgsSnap, memberSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'organizations'),
              where('ownerUid', '==', firebaseUser.uid),
              limit(1)
            )
          ).catch(() => null),
          getDocs(
            query(
              collection(db, 'tenantMemberships'),
              where('uid', '==', firebaseUser.uid),
              limit(1)
            )
          ).catch(() => null),
        ]);
        if (cancelled) return;

        setHasExistingOrgOrMembership(
          Boolean(ownedOrgsSnap && !ownedOrgsSnap.empty) ||
            Boolean(memberSnap && !memberSnap.empty)
        );
        setPendingInvitation(null);
        if (emailLower === BOOTSTRAP_EMAIL) {
          setNeedsOrgSetup(true);
        } else {
          setNeedsOrgSetup(false);
        }
      } catch {
        if (!cancelled) {
          setHasExistingOrgOrMembership(false);
          if ((firebaseUser.email || '').toLowerCase() === BOOTSTRAP_EMAIL) {
            setNeedsOrgSetup(true);
          }
        }
      } finally {
        if (!cancelled) {
          setLoadingProfile(false);
        }
      }
    };

    const unsub = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      { includeMetadataChanges: true },
      (snap) => {
        let expectedOrgId: string | null = null;
        try {
          expectedOrgId = window.sessionStorage.getItem('lb_expected_org_id');
        } catch {
          expectedOrgId = null;
        }

        const cachedOrgId = snap.exists()
          ? ((snap.data() as Partial<UserProfile>).organizationId || '')
          : '';

        // When online, briefly hold back stale cached or optimistic snapshots of users/{uid}
        // so we don't fire org-scoped listeners for an outdated or uncommitted organizationId.
        const isUnconfirmedOnline =
          (snap.metadata.fromCache || snap.metadata.hasPendingWrites) &&
          (typeof navigator === 'undefined' || navigator.onLine !== false);
        const mismatchExpected = Boolean(expectedOrgId && cachedOrgId !== expectedOrgId);
        if (isUnconfirmedOnline && (mismatchExpected || snap.metadata.fromCache)) {
          if (offlineCacheTimer) clearTimeout(offlineCacheTimer);
          offlineCacheTimer = setTimeout(() => {
            void processProfileSnapshot(snap);
          }, mismatchExpected ? 350 : 1200);
          return;
        }

        if (!snap.metadata.fromCache && expectedOrgId && cachedOrgId === expectedOrgId) {
          try {
            window.sessionStorage.removeItem('lb_expected_org_id');
          } catch {
            // Ignore storage errors
          }
        }

        if (offlineCacheTimer) {
          clearTimeout(offlineCacheTimer);
          offlineCacheTimer = null;
        }
        void processProfileSnapshot(snap);
      },
      (error) => {
        if (offlineCacheTimer) {
          clearTimeout(offlineCacheTimer);
          offlineCacheTimer = null;
        }
        setLoadingProfile(false);
        handleFirestoreError(error, OperationType.GET, path);
      }
    );

    return () => {
      cancelled = true;
      if (offlineCacheTimer) {
        clearTimeout(offlineCacheTimer);
      }
      unsub();
    };
  }, [authReady, firebaseUser, authUserVersion]);

  const activeProfileStatus = userProfile?.accountStatus || '';
  const activeProfileOrgId = userProfile?.organizationId || '';
  const activeProfileRoleId = userProfile?.roleId || '';

  // Listen to Organization, Role, Branches, Settings once userProfile is active
  useEffect(() => {
    if (activeProfileStatus !== 'active' || !activeProfileOrgId || !activeProfileRoleId) {
      setUserRole(null);
      setLoadingRole(false);
      setOrganization(null);
      setSystemSettings(null);
      setBranches([]);
      return;
    }

    const orgId = activeProfileOrgId;
    const roleId = activeProfileRoleId;
    let cancelled = false;
    setLoadingRole(true);

    const handleScopedListenerError = (
      err: unknown,
      op: OperationType,
      path: string,
      onPermissionDenied?: () => void
    ) => {
      if (cancelled) return;
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'permission-denied') {
        console.warn(`Scoped listener permission denied on ${path}; awaiting fresh session state.`);
        onPermissionDenied?.();
        return;
      }
      handleFirestoreError(err, op, path);
    };

    const unsubOrg = onSnapshot(
      doc(db, 'organizations', orgId),
      (snap) => {
        if (cancelled) return;
        setOrganization(snap.exists() ? (snap.data() as Organization) : null);
      },
      (err) =>
        handleScopedListenerError(err, OperationType.GET, `organizations/${orgId}`, () => {
          setOrganization(null);
        })
    );

    const unsubRole = onSnapshot(
      doc(db, 'roles', roleId),
      (snap) => {
        if (cancelled) return;
        setUserRole(snap.exists() ? (snap.data() as Role) : null);
        setLoadingRole(false);
      },
      (err) => {
        if (cancelled) return;
        setLoadingRole(false);
        handleScopedListenerError(err, OperationType.GET, `roles/${roleId}`, () => {
          setUserRole(null);
        });
      }
    );

    const unsubBranches = onSnapshot(
      query(collection(db, 'branches'), where('organizationId', '==', orgId)),
      (snap) => {
        if (cancelled) return;
        const list = snap.docs.map((d) => d.data() as Branch);
        list.sort((a, b) => a.branchCode.localeCompare(b.branchCode));
        setBranches(list);
      },
      (err) =>
        handleScopedListenerError(err, OperationType.LIST, 'branches', () => {
          setBranches([]);
        })
    );

    const unsubSettings = onSnapshot(
      query(collection(db, 'systemSettings'), where('organizationId', '==', orgId)),
      (snap) => {
        if (cancelled) return;
        if (!snap.empty) {
          setSystemSettings(snap.docs[0].data() as SystemSettings);
        } else {
          setSystemSettings(null);
        }
      },
      (err) =>
        handleScopedListenerError(err, OperationType.LIST, 'systemSettings', () => {
          setSystemSettings(null);
        })
    );

    return () => {
      cancelled = true;
      unsubOrg();
      unsubRole();
      unsubBranches();
      unsubSettings();
    };
  }, [activeProfileStatus, activeProfileOrgId, activeProfileRoleId]);

  const isSuperAdmin = useMemo(
    () => Boolean(userRole?.scope === 'organization' && userRole?.isActive),
    [userRole]
  );

  const authorizedBranches = useMemo(() => {
    if (!userProfile || userProfile.accountStatus !== 'active') return [];
    if (isSuperAdmin) return branches;
    return branches.filter((b) => userProfile.branchIds.includes(b.branchId));
  }, [branches, isSuperAdmin, userProfile]);

  // Keep activeBranchId valid and synchronized (remember last selected branch per org + user)
  useEffect(() => {
    if (!userProfile || authorizedBranches.length === 0) return;
    const isCurrentAllowed = authorizedBranches.some(
      (b) => b.branchId === activeBranchId
    );
    if (!isCurrentAllowed) {
      let savedBranchId = '';
      if (userProfile.organizationId && userProfile.uid) {
        try {
          savedBranchId =
            window.localStorage.getItem(
              `skymaxpos_last_branch_${userProfile.organizationId}_${userProfile.uid}`
            ) || '';
        } catch {
          savedBranchId = '';
        }
      }
      const def =
        (savedBranchId && authorizedBranches.find((b) => b.branchId === savedBranchId)) ||
        authorizedBranches.find((b) => b.branchId === userProfile.defaultBranchId) ||
        authorizedBranches[0];
      if (def) {
        setActiveBranchState(def.branchId);
      }
    }
  }, [activeBranchId, authorizedBranches, userProfile]);

  const setActiveBranchId = useCallback(
    async (branchId: string) => {
      if (!userProfile || !checkBranchAccess(userProfile, userRole, branchId)) {
        throw new Error('Unauthorized branch selection.');
      }
      setActiveBranchState(branchId);
      if (userProfile.organizationId && userProfile.uid) {
        try {
          window.localStorage.setItem(
            `skymaxpos_last_branch_${userProfile.organizationId}_${userProfile.uid}`,
            branchId
          );
        } catch {
          // Ignore storage errors
        }
      }
      // Background backend verification without blocking UI branch switch
      void apiRequest('/api/auth/verify', { method: 'POST' }).catch(() => {});
    },
    [userProfile, userRole]
  );

  const activeBranch = useMemo(
    () => authorizedBranches.find((b) => b.branchId === activeBranchId) || null,
    [authorizedBranches, activeBranchId]
  );

  const effectivePermissions = useMemo(
    () => resolveEffectivePermissions(userProfile, userRole),
    [userProfile, userRole]
  );

  const hasPermission = useCallback(
    (perm: string) => hasUserPermission(userProfile, userRole, perm),
    [userProfile, userRole]
  );

  const canAccessBranch = useCallback(
    (branchId: string) => checkBranchAccess(userProfile, userRole, branchId),
    [userProfile, userRole]
  );

  const signInWithGoogle = useCallback(async () => {
    setGoogleOtpChecking(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        setGmailAccessToken(credential.accessToken);
      }
      const activeUser = auth.currentUser || result.user;
      setAuthProvider('google.com');
      setFirebaseUser(activeUser);
      setAuthUserVersion((v) => v + 1);
      await evaluateGoogleOtpStatus(activeUser);
    } catch (err) {
      setGoogleOtpChecking(false);
      throw err;
    }
  }, [evaluateGoogleOtpStatus]);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    setGoogleOtpChecking(true);
    evaluatedPasswordOtpKeyRef.current = null;
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      setAuthProvider('password');
      setFirebaseUser(auth.currentUser || cred.user);
      setAuthUserVersion((v) => v + 1);
    } catch (err) {
      setGoogleOtpChecking(false);
      throw err;
    }
  }, []);

  const signUpWithEmail = useCallback(
    async (email: string, password: string, fullName: string): Promise<void> => {
      setGoogleOtpChecking(true);
      evaluatedPasswordOtpKeyRef.current = null;
      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (fullName.trim()) {
          await updateProfile(cred.user, { displayName: fullName.trim() });
        }
        setAuthProvider('password');
        setFirebaseUser(auth.currentUser || cred.user);
        setAuthUserVersion((v) => v + 1);
      } catch (err) {
        setGoogleOtpChecking(false);
        throw err;
      }
    },
    []
  );

  const requestPasswordReset = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const acceptPendingInvitation = useCallback(async () => {
    if (!pendingInvitation) return;
    await claimInvitationForCurrentUser(pendingInvitation);
  }, [pendingInvitation]);

  const sendGoogleOtp = useCallback(
    async (purpose: 'signin' | 'signup' = 'signin') => {
      const activeUser = auth.currentUser;
      if (!activeUser) {
        throw new Error('Sign in first to request a verification code.');
      }
      const idToken = await activeUser.getIdToken();
      const deviceId = getOrCreateTrustedDeviceId();
      const res = await sendGoogleOtpCode(idToken, deviceId, purpose);
      googleChallengeTokenRef.current = res.challengeToken;
      if (res.maskedEmail) {
        setGoogleOtpMaskedEmail(res.maskedEmail);
      }
      return {
        cooldownSeconds: res.cooldownSeconds,
        maskedEmail: res.maskedEmail,
        expiresInMinutes: res.expiresInMinutes,
      };
    },
    []
  );

  const verifyGoogleOtp = useCallback(async (code: string) => {
    const activeUser = auth.currentUser;
    if (!activeUser) {
      throw new Error('Sign in first to verify your code.');
    }
    const idToken = await activeUser.getIdToken();
    const deviceId = getOrCreateTrustedDeviceId();
    const res = await verifyGoogleOtpCode(idToken, {
      deviceId,
      code: code.trim(),
      challengeToken: googleChallengeTokenRef.current,
      trustDevice: true,
    });
    saveStoredTrustProof(activeUser.uid, res.trustProof, res.trustedUntil);
    googleChallengeTokenRef.current = undefined;
    setGoogleOtpTrustedUntil(res.trustedUntil);
    setGoogleOtpRequired(false);
    return { trustedUntil: res.trustedUntil };
  }, []);

  const recheckGoogleOtpStatus = useCallback(async () => {
    evaluatedPasswordOtpKeyRef.current = null;
    setPasswordOtpTrigger((v) => v + 1);
    await evaluateGoogleOtpStatus(auth.currentUser);
  }, [evaluateGoogleOtpStatus]);

  const connectGmail = useCallback(async () => {
    return authorizeGmailAccess();
  }, []);

  const getGmailToken = useCallback(() => {
    return getGmailAccessToken();
  }, []);

  const logout = useCallback(async () => {
    setGmailAccessToken(null);
    await reportTerminalSignedOut(organization?.organizationId || userProfile?.organizationId);
    try {
      window.sessionStorage.removeItem('pos_owner_auth_intent');
      window.sessionStorage.removeItem('pos_verified_owner_uid');
      window.sessionStorage.removeItem('lb_expected_org_id');
    } catch {
      // Ignore storage errors
    }
    await signOut(auth);
  }, [organization?.organizationId, userProfile?.organizationId]);

  const isBootstrapEmail = useMemo(
    () => (firebaseUser?.email || '').toLowerCase() === BOOTSTRAP_EMAIL,
    [firebaseUser]
  );

  // Enforce Email OTP on Email/Password owner sign-up & owner/admin sign-in; staff created by admin/owner sign in straight.
  useEffect(() => {
    if (!authReady || !firebaseUser || authProvider !== 'password') return;
    if (loadingProfile || loadingRole) return;

    let accountKind: 'owner_admin' | 'signup' | 'staff';
    if (isBootstrapEmail || (organization && organization.ownerUid === firebaseUser.uid)) {
      accountKind = 'owner_admin';
    } else if (userProfile) {
      if (userProfile.createdByAdmin === true) {
        accountKind = 'staff';
      } else if (
        userRole?.scope === 'organization' ||
        userProfile.roleId.endsWith('_role_super_admin')
      ) {
        accountKind = 'owner_admin';
      } else {
        accountKind = 'staff';
      }
    } else if (pendingInvitation) {
      accountKind = 'staff';
    } else {
      accountKind = 'signup';
    }

    const evalKey = `${firebaseUser.uid}|${accountKind}|${passwordOtpTrigger}`;
    if (evaluatedPasswordOtpKeyRef.current === evalKey) {
      setGoogleOtpChecking(false);
      return;
    }
    evaluatedPasswordOtpKeyRef.current = evalKey;

    if (accountKind === 'staff') {
      setGoogleOtpRequired(false);
      setGoogleOtpChecking(false);
      return;
    }

    let cancelled = false;
    setGoogleOtpChecking(true);

    const runCheck = async () => {
      try {
        const storedTrust = getStoredTrustProof(firebaseUser.uid);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          if (!cancelled) {
            setGoogleOtpRequired(false);
            setGoogleOtpTrustedUntil(storedTrust?.expiresAtMs ?? null);
          }
          return;
        }
        const idToken = await firebaseUser.getIdToken();
        const deviceId = getOrCreateTrustedDeviceId();
        const status = await checkGoogleOtpStatus(
          idToken,
          deviceId,
          storedTrust?.trustProof,
          accountKind
        );
        if (cancelled) return;
        setGoogleOtpEmailConfigured(status.emailConfigured);
        setGoogleOtpMaskedEmail(status.maskedEmail || firebaseUser.email || '');
        setGoogleOtpTrustedUntil(status.trustedUntil);
        setGoogleOtpRequired(Boolean(status.otpRequired));
      } catch {
        if (cancelled) return;
        const storedTrust = getStoredTrustProof(firebaseUser.uid);
        if (storedTrust) {
          setGoogleOtpRequired(false);
          setGoogleOtpTrustedUntil(storedTrust.expiresAtMs);
        } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setGoogleOtpRequired(false);
        } else {
          setGoogleOtpRequired(true);
          setGoogleOtpMaskedEmail(firebaseUser.email || '');
        }
      } finally {
        if (!cancelled) {
          setGoogleOtpChecking(false);
        }
      }
    };

    void runCheck();
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    firebaseUser,
    authProvider,
    loadingProfile,
    loadingRole,
    isBootstrapEmail,
    organization,
    userProfile,
    userRole,
    pendingInvitation,
    passwordOtpTrigger,
  ]);

  const hasExistingRegistration = useMemo(
    () => Boolean(userProfile || hasExistingOrgOrMembership),
    [userProfile, hasExistingOrgOrMembership]
  );

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      firebaseUser,
      authReady,
      loadingProfile,
      loadingRole,
      userProfile,
      userRole,
      organization,
      systemSettings,
      branches,
      authorizedBranches,
      activeBranchId,
      activeBranch,
      setActiveBranchId,
      pendingInvitation,
      hasExistingRegistration,
      needsOrgSetup,
      isBootstrapEmail,
      isSuperAdmin,
      effectivePermissions,
      hasPermission,
      canAccessBranch,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      requestPasswordReset,
      acceptPendingInvitation,
      authProvider,
      googleOtpChecking,
      googleOtpRequired,
      googleOtpEmailConfigured,
      googleOtpMaskedEmail,
      googleOtpTrustedUntil,
      sendGoogleOtp,
      verifyGoogleOtp,
      recheckGoogleOtpStatus,
      gmailConnected,
      connectGmail,
      getGmailToken,
      logout,
    }),
    [
      firebaseUser,
      authReady,
      loadingProfile,
      loadingRole,
      userProfile,
      userRole,
      organization,
      systemSettings,
      branches,
      authorizedBranches,
      activeBranchId,
      activeBranch,
      setActiveBranchId,
      pendingInvitation,
      hasExistingRegistration,
      needsOrgSetup,
      isBootstrapEmail,
      isSuperAdmin,
      effectivePermissions,
      hasPermission,
      canAccessBranch,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      requestPasswordReset,
      acceptPendingInvitation,
      authProvider,
      googleOtpChecking,
      googleOtpRequired,
      googleOtpEmailConfigured,
      googleOtpMaskedEmail,
      googleOtpTrustedUntil,
      sendGoogleOtp,
      verifyGoogleOtp,
      recheckGoogleOtpStatus,
      gmailConnected,
      connectGmail,
      getGmailToken,
      logout,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
