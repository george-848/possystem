import { sendPasswordResetEmail } from 'firebase/auth';
import {
  deleteDoc,
  deleteField,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  provisionStaffAuthUser,
} from '../lib/firebase';
import type { AccountStatus, Invitation, Role, UserProfile } from '../types/pos';
import { cleanOptional, createNotification, makeId, recordAuditLog } from './auditService';
import { enforceServerEntitlement } from './saasService';

export async function createRole(
  organizationId: string,
  data: {
    name: string;
    description?: string;
    scope: 'organization' | 'branch';
    permissions: string[];
  }
): Promise<string> {
  await enforceServerEntitlement({
    organizationId,
    featureKey: 'advanced_permissions',
  });
  const roleId = makeId('role');
  const path = `roles/${roleId}`;
  try {
    await setDoc(
      doc(db, 'roles', roleId),
      cleanOptional({
        roleId,
        organizationId,
        name: data.name.trim(),
        description: data.description?.trim(),
        scope: data.scope,
        permissions: data.permissions,
        isSystem: false,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    void recordAuditLog({
      organizationId,
      action: 'role.create',
      resourceType: 'role',
      resourceId: roleId,
      details: `Created custom role "${data.name}" (${data.scope}) with ${data.permissions.length} permissions`,
    });
    return roleId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateRole(
  roleId: string,
  organizationId: string,
  updates: Partial<Pick<Role, 'name' | 'description' | 'scope' | 'permissions' | 'isActive'>>
): Promise<void> {
  const path = `roles/${roleId}`;
  const sanitizedUpdates: Record<string, unknown> = cleanOptional({
    ...updates,
    updatedAt: serverTimestamp(),
  });
  if ('name' in updates && updates.name !== undefined) {
    sanitizedUpdates.name = updates.name.trim().slice(0, 100);
  }
  if ('description' in updates) {
    sanitizedUpdates.description = updates.description?.trim().slice(0, 300) || deleteField();
  }
  try {
    await updateDoc(doc(db, 'roles', roleId), sanitizedUpdates);
    void recordAuditLog({
      organizationId,
      action: 'role.permissions_update',
      resourceType: 'role',
      resourceId: roleId,
      details: `Updated role ${roleId}: ${Object.keys(updates).join(', ')}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteUnusedRole(
  roleId: string,
  organizationId: string
): Promise<void> {
  const path = `roles/${roleId}`;
  try {
    await deleteDoc(doc(db, 'roles', roleId));
    void recordAuditLog({
      organizationId,
      action: 'role.delete',
      resourceType: 'role',
      resourceId: roleId,
      details: `Deleted unused custom role ${roleId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createInvitation(
  organizationId: string,
  data: {
    email: string;
    fullName: string;
    phone?: string;
    roleId: string;
    branchIds: string[];
    defaultBranchId: string;
  }
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  await enforceServerEntitlement({
    organizationId,
    quotaResource: 'staff',
    increment: 1,
  });
  const invitationId = makeId('inv');
  const path = `invitations/${invitationId}`;
  try {
    await setDoc(
      doc(db, 'invitations', invitationId),
      cleanOptional({
        invitationId,
        organizationId,
        email: data.email.trim().toLowerCase(),
        fullName: data.fullName.trim(),
        phone: data.phone?.trim(),
        roleId: data.roleId,
        branchIds: data.branchIds,
        defaultBranchId: data.defaultBranchId,
        status: 'pending',
        invitedBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    void createNotification({
      organizationId,
      branchId: data.defaultBranchId,
      type: 'invitation',
      title: 'Staff Invitation Issued',
      message: `Invitation sent to ${data.fullName} (${data.email}).`,
    });
    void recordAuditLog({
      organizationId,
      branchId: data.defaultBranchId,
      action: 'user.invite',
      resourceType: 'invitation',
      resourceId: invitationId,
      details: `Invited ${data.email} with role ${data.roleId} for branches [${data.branchIds.join(', ')}]`,
    });
    return invitationId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeInvitation(
  invitationId: string,
  organizationId: string
): Promise<void> {
  const path = `invitations/${invitationId}`;
  try {
    await updateDoc(doc(db, 'invitations', invitationId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
    void recordAuditLog({
      organizationId,
      action: 'user.invitation_revoke',
      resourceType: 'invitation',
      resourceId: invitationId,
      details: `Revoked invitation ${invitationId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function claimInvitationForCurrentUser(
  invitation: Invitation
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Sign in required to claim invitation.');
  const path = `users/${currentUser.uid}`;
  try {
    await runTransaction(db, async (tx) => {
      const invRef = doc(db, 'invitations', invitation.invitationId);
      const userRef = doc(db, 'users', currentUser.uid);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists() || invSnap.data().status !== 'pending') {
        throw new Error('This invitation is no longer pending.');
      }

      tx.set(
        userRef,
        cleanOptional({
          uid: currentUser.uid,
          fullName: currentUser.displayName || invitation.fullName,
          email: (currentUser.email || invitation.email).toLowerCase(),
          phone: invitation.phone,
          organizationId: invitation.organizationId,
          branchIds: invitation.branchIds,
          defaultBranchId: invitation.defaultBranchId,
          roleId: invitation.roleId,
          grantedPermissions: [],
          deniedPermissions: [],
          accountStatus: 'active',
          createdByAdmin: true,
          invitationId: invitation.invitationId,
          lastLogin: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      tx.set(doc(db, 'tenantMemberships', `${invitation.organizationId}_${currentUser.uid}`), {
        membershipId: `${invitation.organizationId}_${currentUser.uid}`,
        tenantId: invitation.organizationId,
        uid: currentUser.uid,
        email: (currentUser.email || invitation.email).toLowerCase(),
        fullName: currentUser.displayName || invitation.fullName,
        roleId: invitation.roleId,
        branchIds: invitation.branchIds,
        defaultBranchId: invitation.defaultBranchId,
        isOwner: false,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(invRef, {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      });
    });

    void recordAuditLog({
      organizationId: invitation.organizationId,
      branchId: invitation.defaultBranchId,
      action: 'user.invitation_accepted',
      resourceType: 'user',
      resourceId: currentUser.uid,
      details: `User ${currentUser.email} activated account via invitation ${invitation.invitationId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createStaffUserManually(
  organizationId: string,
  data: {
    fullName: string;
    email: string;
    phone?: string;
    password: string;
    roleId: string;
    branchIds: string[];
    defaultBranchId: string;
    accountStatus?: 'active' | 'suspended';
  }
): Promise<{ uid: string }> {
  const currentAdmin = auth.currentUser;
  if (!currentAdmin) throw new Error('Administrator authentication required.');

  const cleanEmail = data.email.trim().toLowerCase();
  const cleanName = data.fullName.trim();
  const cleanPhone = data.phone?.trim();
  const status: AccountStatus = data.accountStatus === 'suspended' ? 'suspended' : 'active';

  if (cleanName.length < 2) {
    throw new Error('Enter a valid full name (at least 2 characters).');
  }
  if (!cleanEmail.includes('@')) {
    throw new Error('Enter a valid work email address.');
  }
  if (data.password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }
  if (!data.roleId || data.branchIds.length === 0) {
    throw new Error('Select a role and at least one assigned branch.');
  }

  const defaultBranchId = data.branchIds.includes(data.defaultBranchId)
    ? data.defaultBranchId
    : data.branchIds[0];

  await enforceServerEntitlement({
    organizationId,
    quotaResource: 'staff',
    increment: 1,
  });

  const { uid } = await provisionStaffAuthUser({
    email: cleanEmail,
    password: data.password,
    displayName: cleanName,
    onAuthCreated: async (newUid) => {
      const userPath = `users/${newUid}`;
      try {
        await setDoc(
          doc(db, 'users', newUid),
          cleanOptional({
            uid: newUid,
            fullName: cleanName,
            email: cleanEmail,
            phone: cleanPhone,
            organizationId,
            branchIds: data.branchIds,
            defaultBranchId,
            roleId: data.roleId,
            grantedPermissions: [],
            deniedPermissions: [],
            accountStatus: status,
            createdByAdmin: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
        await setDoc(doc(db, 'tenantMemberships', `${organizationId}_${newUid}`), {
          membershipId: `${organizationId}_${newUid}`,
          tenantId: organizationId,
          uid: newUid,
          email: cleanEmail,
          fullName: cleanName,
          roleId: data.roleId,
          branchIds: data.branchIds,
          defaultBranchId,
          isOwner: false,
          status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, userPath);
      }
    },
  });

  void createNotification({
    organizationId,
    branchId: defaultBranchId,
    type: 'invitation',
    title: 'Staff Account Created',
    message: `Manual account provisioned for ${cleanName} (${cleanEmail}).`,
  });
  void recordAuditLog({
    organizationId,
    branchId: defaultBranchId,
    action: 'user.create',
    resourceType: 'user',
    resourceId: uid,
    details: `Created staff account for ${cleanEmail} with role ${data.roleId} (${status}) for branches [${data.branchIds.join(', ')}]`,
  });

  return { uid };
}

export async function sendStaffPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail.includes('@')) {
    throw new Error('Valid email address required.');
  }
  await sendPasswordResetEmail(auth, cleanEmail);
}

export async function updateUserAccess(
  targetUid: string,
  organizationId: string,
  updates: Partial<
    Pick<
      UserProfile,
      | 'fullName'
      | 'phone'
      | 'branchIds'
      | 'defaultBranchId'
      | 'roleId'
      | 'grantedPermissions'
      | 'deniedPermissions'
      | 'accountStatus'
    >
  >
): Promise<void> {
  const path = `users/${targetUid}`;
  if (
    updates.grantedPermissions !== undefined ||
    updates.deniedPermissions !== undefined
  ) {
    await enforceServerEntitlement({
      organizationId,
      featureKey: 'advanced_permissions',
    });
  }
  const sanitizedUpdates: Record<string, unknown> = cleanOptional({
    ...updates,
    updatedAt: serverTimestamp(),
  });
  if ('fullName' in updates && updates.fullName !== undefined) {
    sanitizedUpdates.fullName = updates.fullName.trim().slice(0, 160);
  }
  if ('phone' in updates) {
    sanitizedUpdates.phone = updates.phone?.trim().slice(0, 40) || deleteField();
  }

  try {
    await updateDoc(doc(db, 'users', targetUid), sanitizedUpdates);
    const membershipUpdates: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.fullName !== undefined) membershipUpdates.fullName = updates.fullName.trim().slice(0, 160);
    if (updates.roleId !== undefined) membershipUpdates.roleId = updates.roleId;
    if (updates.branchIds !== undefined) membershipUpdates.branchIds = updates.branchIds;
    if (updates.defaultBranchId !== undefined) {
      membershipUpdates.defaultBranchId = updates.defaultBranchId;
    }
    if (updates.accountStatus !== undefined) membershipUpdates.status = updates.accountStatus;
    if (Object.keys(membershipUpdates).length > 1) {
      await updateDoc(
        doc(db, 'tenantMemberships', `${organizationId}_${targetUid}`),
        cleanOptional(membershipUpdates)
      ).catch(() => {
        // Legacy users without tenantMemberships doc yet will be synced via backend/switch
      });
    }
    const action =
      updates.accountStatus === 'suspended'
        ? 'user.suspend'
        : updates.accountStatus === 'active'
          ? 'user.activate'
          : 'user.access_update';
    void recordAuditLog({
      organizationId,
      action,
      resourceType: 'user',
      resourceId: targetUid,
      details: `Updated user ${targetUid}: ${Object.keys(updates).join(', ')}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordUserLastLogin(
  uid: string,
  organizationId: string,
  defaultBranchId?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      lastLogin: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordAuditLog({
      organizationId,
      branchId: defaultBranchId,
      action: 'auth.login_success',
      resourceType: 'user',
      resourceId: uid,
      details: 'Verified session sign-in',
    });
  } catch {
    // Non-fatal if user is suspended or rules reject
  }
}

export function getStatusBadgeStyle(status: AccountStatus | string): string {
  switch (status) {
    case 'active':
    case 'completed':
    case 'approved':
    case 'received':
    case 'processed':
    case 'paid':
      return 'text-emerald-700';
    case 'pending':
    case 'pending_approval':
    case 'dispatched':
    case 'partially_received':
    case 'open':
    case 'draft':
      return 'text-amber-700';
    case 'suspended':
    case 'rejected':
    case 'cancelled':
    case 'revoked':
      return 'text-rose-700';
    default:
      return 'text-slate-600';
  }
}
