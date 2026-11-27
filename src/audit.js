/**
 * Audit logging utility
 * Provides immutable audit trail for all data changes
 */

const { statements } = require('./statements-pg');
const { uid, nowIso } = require('./utils');

/**
 * Log an audit entry
 * @param {Object} params
 * @param {string} params.entityType - 'file' | 'stage' | 'user' | 'update' | 'attachment' | 'auth'
 * @param {string} params.entityId - ID of the entity
 * @param {string} params.action - 'create' | 'update' | 'delete' | 'login' | 'logout' | 'password_reset' | 'import'
 * @param {Object} params.user - { id, name, ip, userAgent }
 * @param {Object|null} params.oldValues - Previous state (JSON-serializable)
 * @param {Object|null} params.newValues - New state (JSON-serializable)
 */
async function logAudit({ entityType, entityId, action, user, oldValues = null, newValues = null }) {
  const id = uid();
  const createdAt = nowIso();

  try {
    await statements.insertAudit.run(
      id,
      entityType,
      entityId,
      action,
      user?.id || null,
      user?.name || null,
      user?.ip || null,
      user?.userAgent || null,
      oldValues ? JSON.stringify(oldValues) : null,
      newValues ? JSON.stringify(newValues) : null,
      createdAt
    );
  } catch (err) {
    // Never throw from audit logging - just log error
    console.error('Audit log failed:', err.message);
  }
}

/**
 * Get audit history for an entity
 * @param {string} entityType
 * @param {string} entityId
 * @param {number} limit
 * @returns {Array}
 */
async function getAuditHistory(entityType, entityId, limit = 50) {
  const rows = await statements.getAuditHistory.all(entityType, entityId, limit);
  return rows.map(row => ({
    ...row,
    old_values: row.old_values ? JSON.parse(row.old_values) : null,
    new_values: row.new_values ? JSON.parse(row.new_values) : null,
  }));
}

/**
 * Middleware to extract user info for audit logging
 */
function auditContext(req) {
  return {
    id: req.user?.id,
    name: req.user?.name,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

module.exports = { logAudit, getAuditHistory, auditContext };