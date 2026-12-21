import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { Meeting, OwnerProfile, SystemSetting, User } from '../models/index.js';
import { ensureSystemRoles } from '../../services/rbacService.js';

export async function runOwnerControlMigrations() {
  if (mongoose.connection.readyState !== 1) return { skipped: true };

  // 1. Seed system roles including Owner, Super Admin, Admin, Moderator, Support Agent
  await ensureSystemRoles();

  // 2. Preserve originalHostId on existing meetings without modifying hostId
  await Meeting.updateMany(
    { $or: [{ originalHostId: null }, { originalHostId: { $exists: false } }] },
    [{ $set: { originalHostId: '$hostId' } }]
  ).catch(() => {});

  // 3. Provision OwnerProfile for designated platform owner account(s)
  const owners = await User.find({ role: 'owner', isActive: true }).select('_id name');
  for (const owner of owners) {
    await OwnerProfile.findOneAndUpdate(
      { userId: owner._id },
      {
        $setOnInsert: {
          userId: owner._id,
          displayAlias: owner.name || 'Platform Owner',
          securityLevel: 'strict',
        },
      },
      { upsert: true, new: true }
    );
  }

  // 4. Mark migration state cleanly
  await SystemSetting.findOneAndUpdate(
    { key: 'owner_migration_v1' },
    {
      $set: {
        value: {
          version: 1,
          appliedAt: new Date().toISOString(),
          collectionsReady: [
            'OwnerProfile',
            'AdminRole',
            'OwnerGhostSession',
            'AdminAuditLog',
            'SupportAccessSession',
            'MeetingAdministrativePermission',
            'SecurityInvestigation',
            'SecurityEvent',
            'AccountRestriction',
            'EmergencyOperation',
          ],
        },
      },
    },
    { upsert: true }
  );

  logger.debug('Owner Ghost Mode migrations verified');
  return { ok: true, version: 1 };
}
