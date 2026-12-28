import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  MailPlus,
  RefreshCw,
  Send,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { QuotaStatusBar } from '../components/FeatureGate';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
  TableToolbar,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useBackOfficeData, useCoreData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { formatAuthErrorMessage } from '../lib/authErrors';
import { formatDateTime } from '../lib/money';
import { sendInvitationViaGmail } from '../lib/gmail';
import { recordAuditLog } from '../services/auditService';
import {
  createInvitation,
  createStaffUserManually,
  revokeInvitation,
  sendStaffPasswordReset,
  updateUserAccess,
} from '../services/rbacService';
import type { Invitation, UserProfile } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

function generateTemporaryPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;

  const bytes = new Uint32Array(length);
  window.crypto.getRandomValues(bytes);

  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];

  for (let i = 4; i < length; i++) {
    chars.push(all[bytes[i] % all.length]);
  }

  // Deterministic Fisher-Yates shuffle using fresh random bytes
  const shuffleBytes = new Uint32Array(length);
  window.crypto.getRandomValues(shuffleBytes);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffleBytes[i] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

export default function UsersPage() {
  const {
    firebaseUser,
    organization,
    branches,
    userProfile,
    hasPermission,
    gmailConnected,
    connectGmail,
    getGmailToken,
    userRole,
    isSuperAdmin,
  } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { users, roles } = useCoreData();
  const { invitations } = useBackOfficeData();
  const { checkQuota } = useEntitlements();
  const { notify } = useToast();

  const canCreate = hasPermission('users.create');
  const canEdit = hasPermission('users.edit');
  const canSuspend = hasPermission('users.suspend');
  const staffQuotaAllowed = checkQuota('staff', 1).allowed;

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [confirmSuspendUser, setConfirmSuspendUser] = useState<UserProfile | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sendingGmail, setSendingGmail] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [createdCredentialsModal, setCreatedCredentialsModal] = useState<{
    fullName: string;
    email: string;
    password: string;
    roleName: string;
    branchSummary: string;
    accountStatus: 'active' | 'suspended';
  } | null>(null);

  const [shareModal, setShareModal] = useState<{
    invitationId: string;
    fullName: string;
    email: string;
    roleName: string;
    branchSummary: string;
    inviteUrl: string;
  } | null>(null);

  const [confirmGmailInvite, setConfirmGmailInvite] = useState<{
    invitationId: string;
    fullName: string;
    email: string;
    roleName: string;
    branchSummary: string;
    inviteUrl: string;
  } | null>(null);

  // Manual user creation form state
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);
  const [newRoleId, setNewRoleId] = useState('');
  const [newBranchIds, setNewBranchIds] = useState<string[]>([]);
  const [newDefaultBranchId, setNewDefaultBranchId] = useState('');
  const [newAccountStatus, setNewAccountStatus] = useState<'active' | 'suspended'>('active');
  const [createAuthNotice, setCreateAuthNotice] = useState<string | null>(null);

  // Optional Google invite link form state
  const [invFullName, setInvFullName] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invPhone, setInvPhone] = useState('');
  const [invRoleId, setInvRoleId] = useState('');
  const [invBranchIds, setInvBranchIds] = useState<string[]>([]);
  const [invDefaultBranchId, setInvDefaultBranchId] = useState('');

  // Edit user state
  const [editRoleId, setEditRoleId] = useState('');
  const [editBranchIds, setEditBranchIds] = useState<string[]>([]);
  const [editDefaultBranchId, setEditDefaultBranchId] = useState('');
  const [editFullName, setEditFullName] = useState('');
  const [editPhone, setEditPhone] = useState('');

  const roleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of roles) map.set(r.roleId, r.name);
    return map;
  }, [roles]);

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of branches) map.set(b.branchId, b.branchName);
    return map;
  }, [branches]);

  const activeRoles = useMemo(() => roles.filter((r) => r.isActive), [roles]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q) ||
        (roleMap.get(u.roleId) || '').toLowerCase().includes(q)
      );
    });
  }, [users, search, roleMap]);

  const paginatedUsers = useMemo(() => {
    const safePage = Math.min(page, Math.max(1, Math.ceil(filteredUsers.length / pageSize)));
    const start = (safePage - 1) * pageSize;
    return filteredUsers.slice(start, start + pageSize);
  }, [filteredUsers, page]);

  const openCreateModal = () => {
    const defaultRole =
      activeRoles.find((r) => r.roleId === 'role_cashier' || r.roleId.endsWith('_role_cashier')) ||
      activeRoles[0];
    const firstBranch = branches[0]?.branchId || '';
    const generated = generateTemporaryPassword();
    setNewFullName('');
    setNewEmail('');
    setNewPhone('');
    setNewPassword(generated);
    setConfirmNewPassword(generated);
    setShowNewPassword(true);
    setShowConfirmNewPassword(true);
    setNewRoleId(defaultRole?.roleId || '');
    setNewBranchIds(firstBranch ? [firstBranch] : []);
    setNewDefaultBranchId(firstBranch);
    setNewAccountStatus('active');
    setCreateAuthNotice(null);
    setCreateOpen(true);
  };

  const toggleNewBranch = (branchId: string) => {
    setNewBranchIds((prev) => {
      const next = prev.includes(branchId)
        ? prev.filter((id) => id !== branchId)
        : [...prev, branchId];
      if (!next.includes(newDefaultBranchId)) {
        setNewDefaultBranchId(next[0] || '');
      }
      return next;
    });
  };

  const handleCreateManualUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;

    const cleanEmail = newEmail.trim().toLowerCase();
    if (!cleanEmail.includes('@') || newFullName.trim().length < 2) {
      notify('error', 'Invalid Details', 'Enter a valid full name and work email address.');
      return;
    }
    if (newPassword.length < 8) {
      notify('error', 'Password Too Short', 'Assign a password of at least 8 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      notify(
        'error',
        'Passwords Do Not Match',
        'Enter the same password in both password fields before creating this account.'
      );
      return;
    }
    if (!newRoleId || newBranchIds.length === 0) {
      notify('error', 'Missing Assignment', 'Select a role and at least one branch.');
      return;
    }

    setSubmitting(true);
    try {
      const defaultBranchId = newBranchIds.includes(newDefaultBranchId)
        ? newDefaultBranchId
        : newBranchIds[0];

      await createStaffUserManually(organization.organizationId, {
        fullName: newFullName.trim(),
        email: cleanEmail,
        phone: newPhone.trim() || undefined,
        password: newPassword,
        roleId: newRoleId,
        branchIds: newBranchIds,
        defaultBranchId,
        accountStatus: newAccountStatus,
      });

      const roleName = roleMap.get(newRoleId) || newRoleId;
      const branchSummary = newBranchIds.map((id) => branchMap.get(id) || id).join(', ');

      setCreateOpen(false);
      setCreateAuthNotice(null);
      setCreatedCredentialsModal({
        fullName: newFullName.trim(),
        email: cleanEmail,
        password: newPassword,
        roleName,
        branchSummary,
        accountStatus: newAccountStatus,
      });
      notify('success', 'Staff Account Created', `${newFullName.trim()} can now sign in with their email & password.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create staff account.';
      if (msg.includes('Email/Password sign-in is not enabled') || msg.includes('operation-not-allowed')) {
        setCreateAuthNotice(msg);
      }
      notify('error', 'Account Creation Failed', msg);
    } finally {
      setSubmitting(false);
    }
  };

  const switchManualToGoogleInvite = () => {
    setInvFullName(newFullName);
    setInvEmail(newEmail);
    setInvPhone(newPhone);
    setInvRoleId(newRoleId);
    setInvBranchIds(newBranchIds);
    setInvDefaultBranchId(newDefaultBranchId || newBranchIds[0] || '');
    setCreateAuthNotice(null);
    setCreateOpen(false);
    setInviteOpen(true);
  };

  const copyCreatedCredentials = async () => {
    if (!createdCredentialsModal) return;
    const text =
      `Multi-Branch POS System Login Credentials\n` +
      `Staff Name: ${createdCredentialsModal.fullName}\n` +
      `Work Email: ${createdCredentialsModal.email}\n` +
      `Password: ${createdCredentialsModal.password}\n` +
      `Role: ${createdCredentialsModal.roleName}\n` +
      `Branch Access: ${createdCredentialsModal.branchSummary}\n` +
      `Login URL: ${window.location.origin}/login`;
    try {
      await navigator.clipboard.writeText(text);
      notify('success', 'Credentials Copied', 'Share these sign-in details securely with your staff member.');
    } catch {
      notify('error', 'Copy Failed', 'Copy the email and password manually from the dialog.');
    }
  };

  const openInviteModal = () => {
    const defaultRole =
      activeRoles.find((r) => r.roleId === 'role_cashier' || r.roleId.endsWith('_role_cashier')) ||
      activeRoles[0];
    const firstBranch = branches[0]?.branchId || '';
    setInvFullName('');
    setInvEmail('');
    setInvPhone('');
    setInvRoleId(defaultRole?.roleId || '');
    setInvBranchIds(firstBranch ? [firstBranch] : []);
    setInvDefaultBranchId(firstBranch);
    setInviteOpen(true);
  };

  const toggleInviteBranch = (branchId: string) => {
    setInvBranchIds((prev) => {
      const next = prev.includes(branchId)
        ? prev.filter((id) => id !== branchId)
        : [...prev, branchId];
      if (!next.includes(invDefaultBranchId)) {
        setInvDefaultBranchId(next[0] || '');
      }
      return next;
    });
  };

  const buildInviteUrl = (invitationId: string, email: string) =>
    `${window.location.origin}/login?invite=${encodeURIComponent(invitationId)}&email=${encodeURIComponent(email)}`;

  const buildMailtoHref = (params: {
    email: string;
    fullName: string;
    roleName: string;
    branchSummary: string;
    inviteUrl: string;
  }) => {
    const orgName = organization?.businessName || 'Multi-Branch POS System';
    const subject = encodeURIComponent(`Staff Invitation: Join ${orgName} on Multi-Branch POS System`);
    const body = encodeURIComponent(
      `Hello ${params.fullName},\n\n` +
        `You have been invited to join ${orgName} on Multi-Branch POS System.\n` +
        `Role: ${params.roleName}\n` +
        `Branch Access: ${params.branchSummary}\n\n` +
        `Open this link and sign in with Google using your email (${params.email}) to activate your account:\n` +
        `${params.inviteUrl}\n`
    );
    return `mailto:${encodeURIComponent(params.email)}?subject=${subject}&body=${body}`;
  };

  const copyInviteLink = async (invitationId: string, inviteUrl: string) => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedId(invitationId);
      setTimeout(() => setCopiedId((prev) => (prev === invitationId ? null : prev)), 2500);
      notify('success', 'Invite Link Copied', 'Share this link with your staff member.');
    } catch {
      notify('error', 'Copy Failed', 'Copy the invitation URL manually from the box.');
    }
  };

  const requestSendViaGmail = (payload: {
    invitationId: string;
    email: string;
    fullName: string;
    roleName: string;
    branchSummary: string;
    inviteUrl: string;
  }) => {
    setConfirmGmailInvite(payload);
  };

  const handleConfirmSendViaGmail = async () => {
    if (!confirmGmailInvite || !organization) return;
    setSendingGmail(true);
    try {
      const accessToken = getGmailToken() || (await connectGmail());
      await sendInvitationViaGmail({
        accessToken,
        recipientEmail: confirmGmailInvite.email,
        recipientName: confirmGmailInvite.fullName,
        organizationName: organization.businessName || 'Multi-Branch POS System',
        roleName: confirmGmailInvite.roleName,
        branchSummary: confirmGmailInvite.branchSummary,
        inviteUrl: confirmGmailInvite.inviteUrl,
      });
      await recordAuditLog({
        organizationId: organization.organizationId,
        action: 'user.invitation_emailed',
        resourceType: 'invitation',
        resourceId: confirmGmailInvite.invitationId,
        details: `Sent invitation email via Gmail to ${confirmGmailInvite.email}`,
      });
      notify(
        'success',
        'Invitation Sent via Gmail',
        `Email sent directly from your Gmail account to ${confirmGmailInvite.email}.`
      );
      setConfirmGmailInvite(null);
      setShareModal(null);
    } catch (err) {
      notify(
        'error',
        'Gmail Send Failed',
        err instanceof Error ? err.message : 'Unable to send invitation through Gmail.'
      );
    } finally {
      setSendingGmail(false);
    }
  };

  const handleCreateInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    const cleanEmail = invEmail.trim().toLowerCase();
    if (!cleanEmail.includes('@') || invFullName.trim().length < 2) {
      notify('error', 'Invalid Details', 'Enter a valid full name and staff email.');
      return;
    }
    if (!invRoleId || invBranchIds.length === 0) {
      notify('error', 'Missing Assignment', 'Select a role and at least one assigned branch.');
      return;
    }

    setSubmitting(true);
    try {
      const invitationId = await createInvitation(organization.organizationId, {
        email: cleanEmail,
        fullName: invFullName.trim(),
        phone: invPhone.trim() || undefined,
        roleId: invRoleId,
        branchIds: invBranchIds,
        defaultBranchId: invDefaultBranchId || invBranchIds[0],
      });

      const roleName = roleMap.get(invRoleId) || invRoleId;
      const branchSummary = invBranchIds.map((id) => branchMap.get(id) || id).join(', ');
      const inviteUrl = buildInviteUrl(invitationId, cleanEmail);

      setInviteOpen(false);
      setShareModal({
        invitationId,
        fullName: invFullName.trim(),
        email: cleanEmail,
        roleName,
        branchSummary,
        inviteUrl,
      });
      notify('success', 'Invite Link Created', `Onboarding link ready for ${cleanEmail}.`);
    } catch (err) {
      notify('error', 'Invite Failed', err instanceof Error ? err.message : 'Unable to create invite.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOrShare = (inv: Invitation) => {
    const roleName = roleMap.get(inv.roleId) || inv.roleId;
    const branchSummary = inv.branchIds.map((id) => branchMap.get(id) || id).join(', ');
    const inviteUrl = buildInviteUrl(inv.invitationId, inv.email);
    setShareModal({
      invitationId: inv.invitationId,
      fullName: inv.fullName,
      email: inv.email,
      roleName,
      branchSummary,
      inviteUrl,
    });
  };

  const openEditUser = (u: UserProfile) => {
    setEditingUser(u);
    setEditFullName(u.fullName);
    setEditPhone(u.phone || '');
    setEditRoleId(u.roleId);
    setEditBranchIds(u.branchIds);
    setEditDefaultBranchId(u.defaultBranchId || u.branchIds[0] || '');
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !editingUser) return;
    if (editBranchIds.length === 0) {
      notify('error', 'Branch Required', 'Assign at least one branch.');
      return;
    }

    setSubmitting(true);
    try {
      await updateUserAccess(editingUser.uid, organization.organizationId, {
        fullName: editFullName.trim(),
        phone: editPhone.trim(),
        roleId: editRoleId,
        branchIds: editBranchIds,
        defaultBranchId: editBranchIds.includes(editDefaultBranchId)
          ? editDefaultBranchId
          : editBranchIds[0],
      });
      notify('success', 'User Access Updated', `${editFullName.trim()} updated.`);
      setEditingUser(null);
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update user.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendPasswordReset = async (email: string) => {
    setResettingPassword(true);
    try {
      await sendStaffPasswordReset(email);
      notify(
        'success',
        'Password Reset Sent',
        `A password reset email was triggered for ${email}.`
      );
    } catch (err) {
      notify(
        'error',
        'Reset Failed',
        formatAuthErrorMessage(err, 'Unable to send password reset email.')
      );
    } finally {
      setResettingPassword(false);
    }
  };

  const handleToggleSuspend = async () => {
    if (!organization || !confirmSuspendUser) return;
    setSubmitting(true);
    try {
      const nextStatus =
        confirmSuspendUser.accountStatus === 'active' ? 'suspended' : 'active';
      await updateUserAccess(confirmSuspendUser.uid, organization.organizationId, {
        accountStatus: nextStatus,
      });
      notify(
        'info',
        `Account ${nextStatus === 'suspended' ? 'Suspended' : 'Activated'}`,
        `${confirmSuspendUser.fullName} is now ${nextStatus}.`
      );
      setConfirmSuspendUser(null);
    } catch (err) {
      notify('error', 'Action Failed', err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevokeInvite = async (invitationId: string) => {
    if (!organization) return;
    try {
      await revokeInvitation(invitationId, organization.organizationId);
      notify('info', 'Invitation Revoked', 'Pending invitation can no longer be claimed.');
    } catch (err) {
      notify('error', 'Revoke Failed', err instanceof Error ? err.message : 'Failed to revoke invite.');
    }
  };

  const pendingInvites = invitations.filter((i) => i.status === 'pending');
  const activeUsersCount = users.filter((u) => u.accountStatus === 'active').length;
  const customOverrideCount = users.filter(
    (u) => (u.grantedPermissions?.length || 0) + (u.deniedPermissions?.length || 0) > 0
  ).length;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumb="People / Staff"
        title="Staff Accounts & Access"
        subtitle="Add staff, set passwords, assign roles, and pick branches."
        icon={<ShieldCheck className="w-5 h-5" />}
        actions={
          canCreate ? (
            <>
              <button
                type="button"
                disabled={!staffQuotaAllowed}
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Create Staff User
              </button>
              <button
                type="button"
                disabled={!staffQuotaAllowed}
                onClick={openInviteModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-3.5 py-2 text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MailPlus className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                Google Invite Link
              </button>
            </>
          ) : undefined
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Total Staff"
          value={users.length}
          icon={<Users className="w-4 h-4" />}
          iconTone="navy"
          subtitle="Provisioned user profiles"
        />
        <KpiCard
          title="Active Accounts"
          value={activeUsersCount}
          icon={<UserCheck className="w-4 h-4" />}
          iconTone="success"
          subtitle={`${Math.max(0, users.length - activeUsersCount)} suspended`}
        />
        <KpiCard
          title="Pending Invites"
          value={pendingInvites.length}
          icon={<MailPlus className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Awaiting Google sign-in"
        />
        <KpiCard
          title="Custom Overrides"
          value={customOverrideCount}
          icon={<KeyRound className="w-4 h-4" />}
          iconTone="teal"
          subtitle="Users with non-default scopes"
        />
      </div>
      )}

      <QuotaStatusBar resource="staff" label="Staff Accounts" />

      {canCreate && !staffQuotaAllowed && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-start gap-2 text-amber-950 dark:text-amber-200">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>
              Your current plan&apos;s staff seat limit is reached. Upgrade your subscription in Billing &amp; Plans to add more users.
            </span>
          </div>
          <Link
            to="/billing"
            className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold whitespace-nowrap shrink-0"
          >
            Upgrade Plan
          </Link>
        </div>
      )}

      {/* Pending Google Invite Links (if any exist) */}
      {pendingInvites.length > 0 && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-5 py-3 bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center gap-2">
            <MailPlus className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            <h3 className="text-sm font-semibold text-[#0F172A] dark:text-white">
              Pending Google Invite Links ({pendingInvites.length})
            </h3>
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {pendingInvites.map((inv) => {
              const inviteUrl = buildInviteUrl(inv.invitationId, inv.email);
              const isCopied = copiedId === inv.invitationId;
              return (
                <div
                  key={inv.invitationId}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div>
                    <p className="font-semibold text-[#0F172A] dark:text-white">
                      {inv.fullName}{' '}
                      <span className="font-normal text-[#64748B] dark:text-slate-400 font-mono">({inv.email})</span>
                    </p>
                    <p className="text-xs text-[#64748B] dark:text-slate-400">
                      Role: {roleMap.get(inv.roleId) || inv.roleId} · Branches:{' '}
                      {inv.branchIds.map((id) => branchMap.get(id) || id).join(', ')}
                    </p>
                  </div>
                  {canCreate && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void copyInviteLink(inv.invitationId, inviteUrl)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-3 py-1.5 text-xs cursor-pointer"
                      >
                        {isCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" /> Copy Link
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          requestSendViaGmail({
                            invitationId: inv.invitationId,
                            email: inv.email,
                            fullName: inv.fullName,
                            roleName: roleMap.get(inv.roleId) || inv.roleId,
                            branchSummary: inv.branchIds.map((id) => branchMap.get(id) || id).join(', '),
                            inviteUrl,
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800/50 bg-emerald-50 dark:bg-emerald-950/30 text-xs font-semibold text-[#16A34A] dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 transition-colors cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" /> Send via Gmail
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResendOrShare(inv)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-3 py-1.5 text-xs cursor-pointer"
                      >
                        <Mail className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" /> Share
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRevokeInvite(inv.invitationId)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-800/50 text-xs font-semibold text-[#DC2626] dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Revoke
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <TableToolbar
        search={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        searchPlaceholder="Search staff by name, email, phone, or assigned role..."
      />

      {/* Staff Table */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        {filteredUsers.length === 0 ? (
          <EmptyState
            icon={<Users className="w-5 h-5" />}
            title="No staff accounts found"
            description="Adjust your search filter or create a new staff account to assign roles and branch access."
          />
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] dark:bg-slate-900/60 text-[#64748B] dark:text-slate-300 border-b border-[#E2E8F0] dark:border-slate-800 text-[11px] uppercase tracking-wider font-semibold">
                    <th className="py-3 px-4">Staff Member</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Assigned Branches</th>
                    <th className="py-3 px-4">Overrides</th>
                    <th className="py-3 px-4">Last Verified Login</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-[13px]">
                  {paginatedUsers.map((u) => {
                    const isSelf = u.uid === userProfile?.uid;
                    const overrideCount =
                      (u.grantedPermissions?.length || 0) + (u.deniedPermissions?.length || 0);
                    return (
                      <tr key={u.uid} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50 transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#0F172A] dark:text-white">
                            {u.fullName}{' '}
                            {isSelf && <span className="text-xs text-[#2563EB] dark:text-blue-400">(You)</span>}
                          </p>
                          <p className="text-[11px] text-[#64748B] dark:text-slate-400 font-mono">{u.email}</p>
                          {u.phone && <p className="text-[11px] text-[#64748B] dark:text-slate-500 font-mono">{u.phone}</p>}
                        </td>
                        <td className="py-3 px-4 font-medium text-[#0F172A] dark:text-slate-200">
                          {roleMap.get(u.roleId) || u.roleId}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#64748B] dark:text-slate-400 max-w-[240px]">
                          {u.branchIds.map((id) => branchMap.get(id) || id).join(', ') || 'Org-wide'}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono text-[#64748B] dark:text-slate-400">
                          {overrideCount > 0
                            ? `+${u.grantedPermissions?.length || 0} / -${u.deniedPermissions?.length || 0}`
                            : 'Role default'}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono text-[#64748B] dark:text-slate-400">
                          {formatDateTime(u.lastLogin)}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={u.accountStatus === 'active' ? 'success' : 'danger'}>
                            {u.accountStatus === 'active' ? 'Active' : 'Suspended'}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openEditUser(u)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors p-1.5 cursor-pointer"
                                title="Edit details, role & branch access"
                              >
                                <Edit2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                              </button>
                            )}
                            {canSuspend && !isSelf && (
                              <button
                                type="button"
                                onClick={() => setConfirmSuspendUser(u)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                                  u.accountStatus === 'active'
                                    ? 'border-red-200 dark:border-red-800/50 text-[#DC2626] dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30'
                                    : 'border-emerald-200 dark:border-emerald-800/50 text-[#16A34A] dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                                }`}
                              >
                                {u.accountStatus === 'active' ? 'Suspend' : 'Activate'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {paginatedUsers.map((u) => {
                const isSelf = u.uid === userProfile?.uid;
                return (
                  <div key={u.uid} className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-[#0F172A] dark:text-white truncate">{u.fullName} {isSelf ? '(You)' : ''}</p>
                        <p className="font-mono text-[11px] text-slate-500 truncate">{u.email}</p>
                      </div>
                      <StatusBadge tone={u.accountStatus === 'active' ? 'success' : 'danger'}>
                        {u.accountStatus === 'active' ? 'Active' : 'Suspended'}
                      </StatusBadge>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-300 truncate">{roleMap.get(u.roleId) || u.roleId}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canEdit && (
                          <button type="button" onClick={() => openEditUser(u)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-2.5 py-1 text-[11px] font-semibold">Edit</button>
                        )}
                        {canSuspend && !isSelf && (
                          <button type="button" onClick={() => setConfirmSuspendUser(u)} className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] dark:border-slate-700 text-[11px] font-semibold">
                            {u.accountStatus === 'active' ? 'Suspend' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalItems={filteredUsers.length}
              onPageChange={setPage}
            />
          </>
        )}
      </div>

      {/* Create Staff User Manually Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/75 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                <UserPlus className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-base font-bold text-[#0F172A] dark:text-white">Create Staff User</h3>
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  Provision a staff account directly with an assigned login password, role, and branch permissions.
                </p>
              </div>
            </div>
            <form onSubmit={(e) => void handleCreateManualUser(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    placeholder="e.g. Ama Mensah"
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="+233 24 000 0000"
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                  Work Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
                  placeholder="cashier@company.com"
                />
              </div>

              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300">
                      Login Password * <span className="font-normal text-[#64748B] dark:text-slate-400">(min 8 chars)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const generated = generateTemporaryPassword();
                        setNewPassword(generated);
                        setConfirmNewPassword(generated);
                        setShowNewPassword(true);
                        setShowConfirmNewPassword(true);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Generate strong password
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full pl-3 pr-10 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
                      placeholder="Assign initial password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] dark:hover:text-slate-200 cursor-pointer"
                      title={showNewPassword ? 'Hide password' : 'Show password'}
                    >
                      {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Confirm Password *
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirmNewPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      minLength={8}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      aria-invalid={confirmNewPassword.length > 0 && newPassword !== confirmNewPassword}
                      className={`w-full pl-3 pr-10 py-2 text-sm font-mono border rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none ${
                        confirmNewPassword.length > 0 && newPassword !== confirmNewPassword
                          ? 'border-red-400 dark:border-red-500 focus:border-red-500'
                          : confirmNewPassword.length > 0 && newPassword === confirmNewPassword
                            ? 'border-emerald-400 dark:border-emerald-500 focus:border-emerald-500'
                            : 'border-[#E2E8F0] dark:border-slate-700 focus:border-[#2563EB]'
                      }`}
                      placeholder="Re-enter initial password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmNewPassword((prev) => !prev)}
                      aria-label={
                        showConfirmNewPassword ? 'Hide confirm password' : 'Show confirm password'
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] dark:hover:text-slate-200 cursor-pointer"
                      title={showConfirmNewPassword ? 'Hide confirm password' : 'Show confirm password'}
                    >
                      {showConfirmNewPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {confirmNewPassword.length > 0 && (
                    <p
                      className={`mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium ${
                        newPassword === confirmNewPassword
                          ? 'text-[#16A34A] dark:text-emerald-400'
                          : 'text-[#DC2626] dark:text-red-400'
                      }`}
                    >
                      {newPassword === confirmNewPassword ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Passwords match</span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Passwords do not match</span>
                        </>
                      )}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Assigned Role *
                  </label>
                  <select
                    value={newRoleId}
                    onChange={(e) => setNewRoleId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {activeRoles.map((r) => (
                      <option key={r.roleId} value={r.roleId}>
                        {r.name} ({r.scope})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Account Status
                  </label>
                  <select
                    value={newAccountStatus}
                    onChange={(e) =>
                      setNewAccountStatus(e.target.value === 'suspended' ? 'suspended' : 'active')
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="active">Active (Immediate Login)</option>
                    <option value="suspended">Suspended (Disabled)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1.5">
                  Authorized Branches *
                </label>
                <div className="space-y-1.5 max-h-40 overflow-y-auto border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320]/60 rounded-lg p-2.5">
                  {branches.map((b) => (
                    <label key={b.branchId} className="flex items-center gap-2 text-sm text-[#0F172A] dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={newBranchIds.includes(b.branchId)}
                        onChange={() => toggleNewBranch(b.branchId)}
                        className="rounded border-[#E2E8F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] accent-[#2563EB]"
                      />
                      <span>
                        {b.branchName}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {newBranchIds.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Default Branch
                  </label>
                  <select
                    value={newDefaultBranchId}
                    onChange={(e) => setNewDefaultBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {newBranchIds.map((id) => (
                      <option key={id} value={id}>
                        {branchMap.get(id) || id}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <p className="text-[11px] text-[#64748B] dark:text-slate-400 bg-[#F8FAFC] dark:bg-slate-800/60 border border-[#E2E8F0] dark:border-slate-800 rounded-lg px-3 py-2 leading-relaxed">
                Staff sign in immediately on the login page using <strong>Work Email + Password</strong>.
                Passwords are stored securely in the authentication vault and never written to the workspace database.
              </p>

              {createAuthNotice && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 p-3.5 space-y-2.5 text-xs text-amber-950 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold">Email/Password Sign-In Currently Disabled</p>
                      <p className="leading-relaxed text-amber-900 dark:text-amber-300">
                        {createAuthNotice} You can still onboard this staff member right now with a Google Invite Link.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={switchManualToGoogleInvite}
                    className="w-full py-2 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <MailPlus className="w-3.5 h-3.5" />
                    Issue Google Invite Link Instead
                  </button>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Creating Account...' : 'Create Staff Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-Time Credentials Confirmation Modal */}
      {createdCredentialsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/75 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-2">
              <span className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 text-[#16A34A] dark:text-emerald-400 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-base font-bold text-[#0F172A] dark:text-white">Staff Account Ready</h3>
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  Save or share these credentials now — the password is hidden once you close this dialog.
                </p>
              </div>
            </div>

            <div className="mt-4 bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <span className="text-[#64748B] dark:text-slate-400">Staff Name</span>
                <span className="font-semibold text-[#0F172A] dark:text-white">{createdCredentialsModal.fullName}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#64748B] dark:text-slate-400">Work Email</span>
                <span className="font-mono font-semibold text-[#0F172A] dark:text-white">
                  {createdCredentialsModal.email}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#64748B] dark:text-slate-400">Password</span>
                <span className="font-mono font-bold text-[#16A34A] dark:text-emerald-400 select-all">
                  {createdCredentialsModal.password}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#64748B] dark:text-slate-400">Role</span>
                <span className="font-medium text-[#0F172A] dark:text-slate-200">{createdCredentialsModal.roleName}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#64748B] dark:text-slate-400">Branches</span>
                <span className="font-medium text-[#0F172A] dark:text-slate-200 text-right">
                  {createdCredentialsModal.branchSummary}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#64748B] dark:text-slate-400">Account Status</span>
                <span className="font-semibold capitalize text-[#0F172A] dark:text-white">
                  {createdCredentialsModal.accountStatus}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#E2E8F0] dark:border-slate-800 pt-3 mt-5">
              <button
                type="button"
                onClick={() => void copyCreatedCredentials()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
              >
                <Copy className="w-4 h-4" />
                Copy Login Details
              </button>
              <button
                type="button"
                onClick={() => setCreatedCredentialsModal(null)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-sm cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional Google Invite Link Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/75 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                <MailPlus className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-base font-bold text-[#0F172A] dark:text-white">Issue Google Invite Link</h3>
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  Optional onboarding link for staff who will sign in with their own Google account instead of a manual password.
                </p>
              </div>
            </div>
            <form onSubmit={(e) => void handleCreateInvitation(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={invFullName}
                    onChange={(e) => setInvFullName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Phone
                  </label>
                  <input
                    type="text"
                    value={invPhone}
                    onChange={(e) => setInvPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                  Staff Google Email *
                </label>
                <input
                  type="email"
                  required
                  value={invEmail}
                  onChange={(e) => setInvEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
                  placeholder="staff@gmail.com"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                  Assigned Role *
                </label>
                <select
                  value={invRoleId}
                  onChange={(e) => setInvRoleId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  {activeRoles.map((r) => (
                    <option key={r.roleId} value={r.roleId}>
                      {r.name} ({r.scope})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1.5">
                  Authorized Branches *
                </label>
                <div className="space-y-1.5 max-h-40 overflow-y-auto border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320]/60 rounded-lg p-2.5">
                  {branches.map((b) => (
                    <label key={b.branchId} className="flex items-center gap-2 text-sm text-[#0F172A] dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={invBranchIds.includes(b.branchId)}
                        onChange={() => toggleInviteBranch(b.branchId)}
                        className="rounded border-[#E2E8F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] accent-[#2563EB]"
                      />
                      <span>
                        {b.branchName}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
              {invBranchIds.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Default Branch
                  </label>
                  <select
                    value={invDefaultBranchId}
                    onChange={(e) => setInvDefaultBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {invBranchIds.map((id) => (
                      <option key={id} value={id}>
                        {branchMap.get(id) || id}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="flex items-center justify-end gap-3 border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => setInviteOpen(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
                >
                  {submitting ? 'Generating...' : 'Create Invite Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/75 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                <Edit2 className="w-4 h-4" />
              </span>
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white truncate">
                Edit Staff Access — {editingUser.email}
              </h3>
            </div>
            <form onSubmit={(e) => void handleSaveUserEdit(e)} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">Phone</label>
                  <input
                    type="text"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">Role</label>
                <select
                  value={editRoleId}
                  onChange={(e) => setEditRoleId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  {activeRoles.map((r) => (
                    <option key={r.roleId} value={r.roleId}>
                      {r.name} ({r.scope})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1.5">
                  Assigned Branches
                </label>
                <div className="space-y-1.5 max-h-40 overflow-y-auto border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320]/60 rounded-lg p-2.5">
                  {branches.map((b) => (
                    <label key={b.branchId} className="flex items-center gap-2 text-sm text-[#0F172A] dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={editBranchIds.includes(b.branchId)}
                        onChange={() =>
                          setEditBranchIds((prev) =>
                            prev.includes(b.branchId)
                              ? prev.filter((id) => id !== b.branchId)
                              : [...prev, b.branchId]
                          )
                        }
                        className="rounded border-[#E2E8F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] accent-[#2563EB]"
                      />
                      <span>
                        {b.branchName}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
              {editBranchIds.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-300 mb-1">
                    Default Branch
                  </label>
                  <select
                    value={editDefaultBranchId}
                    onChange={(e) => setEditDefaultBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {editBranchIds.map((id) => (
                      <option key={id} value={id}>
                        {branchMap.get(id) || id}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="pt-3 border-t border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={resettingPassword}
                  onClick={() => void handleSendPasswordReset(editingUser.email)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-3 py-1.5 text-xs cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                  {resettingPassword ? 'Sending Reset...' : 'Send Password Reset Email'}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingUser(null)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-sm cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
                  >
                    {submitting ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Share Invitation Link / Email Fallback Modal */}
      {shareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/75 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-3">
              <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                <MailPlus className="w-4 h-4" />
              </span>
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                Google Invite Link Ready
              </h3>
            </div>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mb-4 leading-relaxed">
              The onboarding link for <strong className="text-[#0F172A] dark:text-white">{shareModal.fullName}</strong> (
              <span className="font-mono">{shareModal.email}</span>) is saved.
            </p>

            <div className="bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3 mb-4 space-y-2">
              <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-300">
                1. Share this onboarding link with {shareModal.fullName}:
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareModal.inviteUrl}
                  onFocus={(e) => e.target.select()}
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  type="button"
                  onClick={() => void copyInviteLink(shareModal.invitationId, shareModal.inviteUrl)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors shrink-0 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </button>
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                2. Ask them to click <strong>Sign In with Google</strong> using{' '}
                <span className="font-mono text-[#0F172A] dark:text-slate-200">{shareModal.email}</span> to claim their
                role ({shareModal.roleName}) immediately.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
              <button
                type="button"
                onClick={() => requestSendViaGmail(shareModal)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
              >
                <Send className="w-4 h-4" />
                {gmailConnected ? 'Send via Gmail' : 'Connect & Send via Gmail'}
              </button>
              <a
                href={buildMailtoHref(shareModal)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-sm"
              >
                <Mail className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                Open Email Draft
              </a>
              <button
                type="button"
                onClick={() => setShareModal(null)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-sm cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmGmailInvite)}
        title="Send Invitation Email via Gmail?"
        description={
          confirmGmailInvite
            ? `Send an onboarding invitation email from ${firebaseUser?.email || 'your Google account'} to ${confirmGmailInvite.fullName} (${confirmGmailInvite.email}) for role "${confirmGmailInvite.roleName}" (${confirmGmailInvite.branchSummary})?`
            : ''
        }
        confirmLabel={
          gmailConnected ? 'Send Email via Gmail' : 'Authorize Gmail & Send'
        }
        loading={sendingGmail}
        onConfirm={() => void handleConfirmSendViaGmail()}
        onCancel={() => {
          if (!sendingGmail) setConfirmGmailInvite(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmSuspendUser)}
        title={
          confirmSuspendUser?.accountStatus === 'active'
            ? 'Suspend Staff Account?'
            : 'Reactivate Staff Account?'
        }
        description={
          confirmSuspendUser?.accountStatus === 'active'
            ? `Suspending ${confirmSuspendUser?.fullName} immediately revokes all POS, inventory, and API access.`
            : `Restore active access for ${confirmSuspendUser?.fullName}.`
        }
        confirmLabel={
          confirmSuspendUser?.accountStatus === 'active' ? 'Suspend Account' : 'Activate Account'
        }
        destructive={confirmSuspendUser?.accountStatus === 'active'}
        loading={submitting}
        onConfirm={() => void handleToggleSuspend()}
        onCancel={() => setConfirmSuspendUser(null)}
      />
    </div>
  );
}
