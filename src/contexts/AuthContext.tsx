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
  reauthenticateWithPopup,
  sendEmailVerification,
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
import { apiRequest } from '../services/auditService';
import {
  claimInvitationForCurrentUser,
  recordUserLastLogin,
} from '../services/rbacService';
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
  googleRegistrationVerified: boolean;
  needsOrgSetup: boolean;
  isBootstrapEmail: boolean;
  isSuperAdmin: boolean;
  effectivePermissions: Set<string>;
  hasPermission: (perm: string) => boolean;
  canAccessBranch: (branchId: string) => boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, fullName: string) => Promise<void>;
  verifyOwnerAccountForSetup: (confirmedEmail: string) => Promise<void>;
  reverifyWithGooglePopup: () => Promise<void>;
  sendVerificationEmailForCurrentUser: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  acceptPendingInvitation: () => Promise<void>;
  gmailConnected: boolean;
  connectGmail: () => Promise<string>;
  getGmailToken: () => string | null;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const BOOTSTRAP_EMAIL = 'appiahkubi848@gmail.com';

const VERIFIED_OWNER_UID_STORAGE_KEY = 'pos_verified_owner_uid';

function readStoredVerifiedOwnerUid(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(VERIFIED_OWNER_UID_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredVerifiedOwnerUid(uid: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (uid) {
      window.sessionStorage.setItem(VERIFIED_OWNER_UID_STORAGE_KEY, uid);
    } else {
      window.sessionStorage.removeItem(VERIFIED_OWNER_UID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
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
  const [verifiedSetupUid, setVerifiedSetupUid] = useState<string | null>(readStoredVerifiedOwnerUid);
  const [verifiedEmailUid, setVerifiedEmailUid] = useState<string | null>(null);
  const [needsOrgSetup, setNeedsOrgSetup] = useState(false);
  const loginLoggedUidRef = useRef<string | null>(null);
  const userRoleRef = useRef<Role | null>(null);
  userRoleRef.current = userRole;
  const [gmailConnected, setGmailConnected] = useState(false);

  useEffect(() => {
    return subscribeGmailToken(setGmailConnected);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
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
        setVerifiedSetupUid(null);
        setVerifiedEmailUid(null);
        writeStoredVerifiedOwnerUid(null);
        setNeedsOrgSetup(false);
        setLoadingProfile(false);
        setLoadingRole(false);
        loginLoggedUidRef.current = null;
        return;
      }
      const storedUid = readStoredVerifiedOwnerUid();
      if (storedUid && storedUid !== user.uid) {
        setVerifiedSetupUid(null);
        writeStoredVerifiedOwnerUid(null);
      }
      setLoadingProfile(true);
      void apiRequest('/api/auth/verify', { method: 'POST' }).catch(() => {});
    });
    return () => unsub();
  }, []);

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
        if (emailLower) {
          const invSnap = await getDocs(
            query(
              collection(db, 'invitations'),
              where('email', '==', emailLower),
              where('status', '==', 'pending')
            )
          );
          if (cancelled) return;
          if (!invSnap.empty) {
            setPendingInvitation(invSnap.docs[0].data() as Invitation);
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
        if (snap.metadata.fromCache && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          if (offlineCacheTimer) clearTimeout(offlineCacheTimer);
          offlineCacheTimer = setTimeout(() => {
            void processProfileSnapshot(snap);
          }, 1800);
          return;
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
  }, [authReady, firebaseUser]);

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
    setLoadingRole(true);

    const unsubOrg = onSnapshot(
      doc(db, 'organizations', orgId),
      (snap) => {
        setOrganization(snap.exists() ? (snap.data() as Organization) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `organizations/${orgId}`)
    );

    const unsubRole = onSnapshot(
      doc(db, 'roles', roleId),
      (snap) => {
        setUserRole(snap.exists() ? (snap.data() as Role) : null);
        setLoadingRole(false);
      },
      (err) => {
        setLoadingRole(false);
        handleFirestoreError(err, OperationType.GET, `roles/${roleId}`);
      }
    );

    const unsubBranches = onSnapshot(
      query(collection(db, 'branches'), where('organizationId', '==', orgId)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Branch);
        list.sort((a, b) => a.branchCode.localeCompare(b.branchCode));
        setBranches(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'branches')
    );

    const unsubSettings = onSnapshot(
      query(collection(db, 'systemSettings'), where('organizationId', '==', orgId)),
      (snap) => {
        if (!snap.empty) {
          setSystemSettings(snap.docs[0].data() as SystemSettings);
        } else {
          setSystemSettings(null);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'systemSettings')
    );

    return () => {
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

  // Keep activeBranchId valid and synchronized
  useEffect(() => {
    if (!userProfile || authorizedBranches.length === 0) return;
    const isCurrentAllowed = authorizedBranches.some(
      (b) => b.branchId === activeBranchId
    );
    if (!isCurrentAllowed) {
      const def =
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
      // Fresh backend token verification check on active branch switch
      await apiRequest('/api/auth/verify', { method: 'POST' }).catch(() => {});
      setActiveBranchState(branchId);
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
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      setGmailAccessToken(credential.accessToken);
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const signUpWithEmail = useCallback(
    async (email: string, password: string, fullName: string) => {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (fullName.trim()) {
        await updateProfile(cred.user, { displayName: fullName.trim() });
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

  const connectGmail = useCallback(async () => {
    return authorizeGmailAccess();
  }, []);

  const getGmailToken = useCallback(() => {
    return getGmailAccessToken();
  }, []);

  const verifyOwnerAccountForSetup = useCallback(async (confirmedEmail: string) => {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Sign in with your Google or owner account before verifying.');
    }

    await user.reload();
    const refreshed = auth.currentUser || user;

    if (!refreshed.emailVerified) {
      throw new Error(
        'Your email address is not verified yet. Open the verification link in your inbox or use a verified Google account.'
      );
    }

    const activeEmail = (refreshed.email || '').trim().toLowerCase();
    const typedEmail = confirmedEmail.trim().toLowerCase();
    if (!activeEmail || activeEmail !== typedEmail) {
      throw new Error(
        `Confirmation email does not match your signed-in account (${refreshed.email || 'unknown'}).`
      );
    }

    await refreshed.getIdToken(true);
    await apiRequest('/api/auth/verify', { method: 'POST' }).catch(() => {});
    setVerifiedEmailUid(refreshed.uid);
    setVerifiedSetupUid(refreshed.uid);
    writeStoredVerifiedOwnerUid(refreshed.uid);
  }, []);

  const reverifyWithGooglePopup = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Sign in first to verify your Google account.');
    }
    const verifyProvider = new GoogleAuthProvider();
    verifyProvider.setCustomParameters({
      prompt: 'select_account',
      ...(user.email ? { login_hint: user.email } : {}),
    });
    const result = await reauthenticateWithPopup(user, verifyProvider);
    await result.user.reload();
    if (!result.user.emailVerified) {
      throw new Error('Google did not confirm a verified email address for this account.');
    }
    await result.user.getIdToken(true);
    await apiRequest('/api/auth/verify', { method: 'POST' }).catch(() => {});
    setVerifiedEmailUid(result.user.uid);
    setVerifiedSetupUid(result.user.uid);
    writeStoredVerifiedOwnerUid(result.user.uid);
  }, []);

  const sendVerificationEmailForCurrentUser = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('No active user session found.');
    }
    await sendEmailVerification(user);
  }, []);

  const logout = useCallback(async () => {
    setGmailAccessToken(null);
    setVerifiedEmailUid(null);
    setVerifiedSetupUid(null);
    writeStoredVerifiedOwnerUid(null);
    try {
      window.sessionStorage.removeItem('pos_owner_auth_intent');
    } catch {
      // Ignore storage errors
    }
    await signOut(auth);
  }, []);

  const isBootstrapEmail = useMemo(
    () => (firebaseUser?.email || '').toLowerCase() === BOOTSTRAP_EMAIL,
    [firebaseUser]
  );

  const hasExistingRegistration = useMemo(
    () => Boolean(userProfile || hasExistingOrgOrMembership),
    [userProfile, hasExistingOrgOrMembership]
  );

  const googleRegistrationVerified = useMemo(
    () =>
      Boolean(
        firebaseUser &&
          (firebaseUser.emailVerified || verifiedEmailUid === firebaseUser.uid) &&
          verifiedSetupUid &&
          verifiedSetupUid === firebaseUser.uid
      ),
    [firebaseUser, verifiedEmailUid, verifiedSetupUid]
  );

  return (
    <AuthContext.Provider
      value={{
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
        googleRegistrationVerified,
        needsOrgSetup,
        isBootstrapEmail,
        isSuperAdmin,
        effectivePermissions,
        hasPermission,
        canAccessBranch,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        verifyOwnerAccountForSetup,
        reverifyWithGooglePopup,
        sendVerificationEmailForCurrentUser,
        requestPasswordReset,
        acceptPendingInvitation,
        gmailConnected,
        connectGmail,
        getGmailToken,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
