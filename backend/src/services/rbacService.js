import mongoose from 'mongoose';
import { OWNER_PERMISSIONS, ROLE_LEVELS } from '../constants/index.js';
import {
  AdminAuditLog,
  AdminRole,
  Session,
  User,
} from '../database/models/index.js';
import { ApiError } from '../utils/ApiError.js';

export const ADMIN_PERMISSIONS = [
  'view_overview',
  'view_analytics',
  'view_users',
  'manage_users',
  'revoke_sessions',
  'view_meetings',
  'manage_meetings',
  'view_recordings',
  'manage_recording_policies',
  'access_recordings_with_consent',
  'manage_email_config',
  'create_email_campaigns',
  'approve_email_campaigns',
  'send_email_campaigns',
  'manage_subscribers',
  'manage_auth_settings',
  'configure_ai',
  'view_ai_usage',
  'manage_storage_providers',
  'manage_rate_limits',
  'manage_legal',
  'manage_app_settings',
  'manage_roles',
  'view_audit_logs',
  'enter_support_observer_mode',
  'admin_intervention',
  ...OWNER_PERMISSIONS,
];

// Permissions strictly reserved to the protected Owner role
export const OWNER_ONLY_PERMISSIONS = new Set([
  'manage_roles',
  'manage_owner_security',
  ...OWNER_PERMISSIONS,
]);

export function normalizeCanonicalRole(user) {
  if (!user) return ROLE_LEVELS.USER;
  if (user.role === 'owner') return ROLE_LEVELS.OWNER;
  const k = String(user.adminRoleKey || '').toLowerCase();
  if (k === 'super_admin') return ROLE_LEVELS.SUPER_ADMIN;
  if (k === 'admin') return ROLE_LEVELS.ADMIN;
  if (k === 'moderator') return ROLE_LEVELS.MODERATOR;
  if (k === 'support_agent' || k === 'support_admin') return ROLE_LEVELS.SUPPORT_AGENT;
  return ROLE_LEVELS.USER;
}

export const SYSTEM_ROLES = [
  {
    key: 'owner',
    name: 'Owner',
    description: 'Full platform ownership, Ghost Mode authority, security policy, and role management.',
    isSystem: true,
    isProtectedOwner: true,
    permissions: [...ADMIN_PERMISSIONS],
  },
  {
    key: 'super_admin',
    name: 'Super Admin',
    description: 'Broad operational administration without ability to access Owner Ghost Mode or override Owner.',
    isSystem: true,
    isProtectedOwner: false,
    permissions: ADMIN_PERMISSIONS.filter((p) => !OWNER_ONLY_PERMISSIONS.has(p)),
  },
  {
    key: 'admin',
    name: 'Admin',
    description: 'Standard user, meeting, legal, and operations administrator.',
    isSystem: true,
    isProtectedOwner: false,
    permissions: [
      'view_overview',
      'view_analytics',
      'view_users',
      'manage_users',
      'revoke_sessions',
      'view_meetings',
      'manage_meetings',
      'view_recordings',
      'manage_legal',
      'view_audit_logs',
      'enter_support_observer_mode',
      'manage_app_settings',
    ],
  },
  {
    key: 'support_agent',
    name: 'Support Agent',
    description: 'Consent-gated support troubleshooting and masked account diagnostics.',
    isSystem: true,
    isProtectedOwner: false,
    permissions: [
      'view_overview',
      'view_users',
      'revoke_sessions',
      'view_meetings',
      'access_recordings_with_consent',
      'enter_support_observer_mode',
      'view_audit_logs',
    ],
  },
  {
    key: 'support_admin',
    name: 'Support Admin',
    description: 'Consent-gated support observer mode and masked user troubleshooting.',
    isSystem: true,
    isProtectedOwner: false,
    permissions: [
      'view_overview',
      'view_users',
      'revoke_sessions',
      'view_meetings',
      'view_recordings',
      'access_recordings_with_consent',
      'enter_support_observer_mode',
      'view_audit_logs',
    ],
  },
  {
    key: 'moderator',
    name: 'Moderator',
    description: 'Meeting moderation and participant abuse management.',
    isSystem: true,
    isProtectedOwner: false,
    permissions: ['view_overview', 'view_users', 'view_meetings', 'manage_meetings', 'view_audit_logs'],
  },
  {
    key: 'email_manager',
    name: 'Email Manager',
    description: 'Email API provider setup, Email Studio templates, campaigns, and subscribers.',
    isSystem: true,
    isProtectedOwner: false,
    permissions: [
      'view_overview',
      'manage_email_config',
      'create_email_campaigns',
      'approve_email_campaigns',
      'send_email_campaigns',
      'manage_subscribers',
    ],
  },
  {
    key: 'analytics_viewer',
    name: 'Analytics Viewer',
    description: 'Read-only visibility into application metrics, AI usage, and audit trails.',
    isSystem: true,
    isProtectedOwner: false,
    permissions: ['view_overview', 'view_analytics', 'view_ai_usage', 'view_audit_logs'],
  },
  {
    key: 'storage_manager',
    name: 'Storage Manager',
    description: 'Cloud storage provider health, recording storage toggles, and retention policies.',
    isSystem: true,
    isProtectedOwner: false,
    permissions: [
      'view_overview',
      'view_recordings',
      'manage_recording_policies',
      'manage_storage_providers',
    ],
  },
];

export async function ensureSystemRoles() {
  if (mongoose.connection.readyState !== 1) return [];
  for (const role of SYSTEM_ROLES) {
    if (role.key === 'owner') {
      await AdminRole.findOneAndUpdate(
        { key: 'owner' },
        {
          $set: { permissions: role.permissions, isSystem: true, isProtectedOwner: true },
          $setOnInsert: { name: role.name, description: role.description },
        },
        { upsert: true, new: true }
      );
    } else {
      await AdminRole.findOneAndUpdate(
        { key: role.key },
        { $setOnInsert: role },
        { upsert: true, new: true }
      );
    }
  }
  return AdminRole.find().sort({ isProtectedOwner: -1, isSystem: -1, name: 1 });
}

export async function resolveUserPermissions(user) {
  if (!user) return [];
  if (user.role === 'owner') return [...ADMIN_PERMISSIONS];
  if (!user.adminRoleKey) return [];
  await ensureSystemRoles();
  const roleDoc = await AdminRole.findOne({ key: user.adminRoleKey });
  if (!roleDoc) return [];
  // Safety: never let non-owner users inherit owner-protected permissions via DB tampering
  return (roleDoc.permissions || []).filter((p) => !OWNER_ONLY_PERMISSIONS.has(p));
}

export async function attachResolvedPermissions(userDoc) {
  if (!userDoc) return null;
  const permissions = await resolveUserPermissions(userDoc);
  const plain = userDoc.toJSON ? userDoc.toJSON() : { ...userDoc };
  plain.permissions = permissions;
  plain.preferences = plain.preferences || {};
  plain.preferences.meeting = plain.preferences.meeting || {};
  if (typeof plain.preferences.meeting.autoMinimizeOnTabSwitch !== 'boolean') {
    plain.preferences.meeting.autoMinimizeOnTabSwitch = true;
  }
  return plain;
}

export async function createCustomRole({ key, name, description = '', permissions = [], actor, ipAddress = '' }) {
  await ensureSystemRoles();
  const cleanKey = String(key || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 48);
  if (!cleanKey || SYSTEM_ROLES.some((r) => r.key === cleanKey)) {
    throw ApiError.badRequest('Role key is invalid or reserved for a system role', 'INVALID_ROLE_KEY');
  }

  const sanitizedPerms = permissions.filter(
    (p) => ADMIN_PERMISSIONS.includes(p) && !OWNER_ONLY_PERMISSIONS.has(p)
  );

  const created = await AdminRole.create({
    key: cleanKey,
    name: name.trim(),
    description: description.trim(),
    isSystem: false,
    isProtectedOwner: false,
    permissions: sanitizedPerms,
    updatedBy: actor._id,
  });

  await AdminAuditLog.create({
    actorUserId: actor._id,
    actorEmail: actor.email,
    actorName: actor.name,
    action: 'role.created',
    targetType: 'system',
    targetId: String(created._id),
    targetLabel: `${created.name} (${created.key})`,
    metadata: { permissions: sanitizedPerms },
    ipAddress,
  });

  return created;
}

export async function updateRolePermissions({ roleKey, name, description, permissions, actor, ipAddress = '' }) {
  await ensureSystemRoles();
  const roleDoc = await AdminRole.findOne({ key: roleKey });
  if (!roleDoc) throw ApiError.notFound('Role not found', 'ROLE_NOT_FOUND');
  if (roleDoc.isProtectedOwner || roleDoc.key === 'owner') {
    throw ApiError.forbidden('Protected Owner role cannot be modified', 'OWNER_ROLE_PROTECTED');
  }

  if (typeof name === 'string' && name.trim()) roleDoc.name = name.trim();
  if (typeof description === 'string') roleDoc.description = description.trim();
  if (Array.isArray(permissions)) {
    roleDoc.permissions = permissions.filter(
      (p) => ADMIN_PERMISSIONS.includes(p) && !OWNER_ONLY_PERMISSIONS.has(p)
    );
  }
  roleDoc.updatedBy = actor._id;
  await roleDoc.save();

  // Revoke active sessions & increment tokenVersion of users assigned this modified role so stale privileges cannot persist
  const impactedUsers = await User.find({ adminRoleKey: roleDoc.key }).select('_id');
  if (impactedUsers.length) {
    const impactedIds = impactedUsers.map((u) => u._id);
    await Promise.all([
      Session.deleteMany({ userId: { $in: impactedIds } }),
      User.updateMany({ _id: { $in: impactedIds } }, { $inc: { tokenVersion: 1 } }),
    ]);
  }

  await AdminAuditLog.create({
    actorUserId: actor._id,
    actorEmail: actor.email,
    actorName: actor.name,
    action: 'role.updated',
    targetType: 'system',
    targetId: String(roleDoc._id),
    targetLabel: `${roleDoc.name} (${roleDoc.key})`,
    metadata: { permissions: roleDoc.permissions },
    ipAddress,
  });

  return roleDoc;
}

export async function deleteCustomRole({ roleKey, actor, ipAddress = '' }) {
  await ensureSystemRoles();
  const roleDoc = await AdminRole.findOne({ key: roleKey });
  if (!roleDoc) throw ApiError.notFound('Role not found');
  if (roleDoc.isSystem || roleDoc.isProtectedOwner) {
    throw ApiError.forbidden('System and Owner roles cannot be deleted', 'SYSTEM_ROLE_PROTECTED');
  }

  await User.updateMany({ adminRoleKey: roleDoc.key }, { $set: { adminRoleKey: '' } });
  await AdminRole.deleteOne({ _id: roleDoc._id });

  await AdminAuditLog.create({
    actorUserId: actor._id,
    actorEmail: actor.email,
    actorName: actor.name,
    action: 'role.deleted',
    targetType: 'system',
    targetId: String(roleDoc._id),
    targetLabel: `${roleDoc.name} (${roleDoc.key})`,
    ipAddress,
  });

  return { deleted: true, key: roleDoc.key };
}

export async function assignUserAdminRole({ targetUserId, adminRoleKey, actor, ipAddress = '' }) {
  if (String(targetUserId) === String(actor._id)) {
    throw ApiError.forbidden(
      'Administrators cannot modify or escalate their own role',
      'SELF_ROLE_CHANGE_FORBIDDEN'
    );
  }
  const targetUser = await User.findById(targetUserId);
  if (!targetUser) throw ApiError.notFound('Target user not found');
  if (targetUser.role === 'owner') {
    throw ApiError.forbidden('Protected Owner account cannot be reassigned', 'OWNER_PROTECTED');
  }

  await ensureSystemRoles();
  const cleanKey = String(adminRoleKey || '').trim().toLowerCase();
  if (cleanKey === 'owner') {
    throw ApiError.forbidden('The Owner role cannot be granted via role assignment', 'OWNER_PROTECTED');
  }
  if (cleanKey) {
    const roleExists = await AdminRole.findOne({ key: cleanKey });
    if (!roleExists || roleExists.isProtectedOwner) {
      throw ApiError.badRequest('Selected role does not exist or cannot be assigned', 'INVALID_ROLE');
    }
  }

  const prevRole = targetUser.adminRoleKey || '';
  targetUser.adminRoleKey = cleanKey;
  targetUser.tokenVersion = (targetUser.tokenVersion || 0) + 1;
  await targetUser.save();

  // Enforce clean privilege transition by revoking existing sessions
  await Session.deleteMany({ userId: targetUser._id });

  await AdminAuditLog.create({
    actorUserId: actor._id,
    actorEmail: actor.email,
    actorName: actor.name,
    action: cleanKey ? 'role.assigned' : 'role.revoked',
    targetType: 'user',
    targetId: String(targetUser._id),
    targetLabel: targetUser.email,
    metadata: { previousRole: prevRole, nextRole: cleanKey },
    ipAddress,
  });

  return attachResolvedPermissions(targetUser);
}
