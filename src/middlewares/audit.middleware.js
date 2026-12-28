const { AuditLog } = require('../models');

async function recordAudit({ req, action, entityType = '', entityId = '', description = '', metadata = {} }) {
  try {
    await AuditLog.create({
      actorUserId: req?.user?._id,
      actorRole: req?.user?.role || '',
      action,
      entityType,
      entityId: entityId ? String(entityId) : '',
      description,
      ipAddress: req?.ip || req?.headers?.['x-forwarded-for'] || '',
      metadata,
    });
  } catch (err) {
    console.warn('[Audit] Failed to write audit log:', err.message);
  }
}

module.exports = { recordAudit };
