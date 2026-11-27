/**
 * PostgreSQL Statements Layer
 * Provides the same interface as db.js statements but uses pg pool
 */
const { pool, run, get, all, transaction } = require('./db-pg');
const { uid, nowIso } = require('./utils');

/**
 * User statements
 */
const userStatements = {
  userById: {
    get: (id) => get('SELECT * FROM users WHERE id = $1', [id]),
  },
  userByEmail: {
    get: (email) => get('SELECT * FROM users WHERE email = $1', [email.toLowerCase()]),
  },
  userCount: {
    get: () => get('SELECT COUNT(*) as n FROM users'),
  },
  activeAdminsExcept: {
    get: (excludeId) => get('SELECT COUNT(*) as n FROM users WHERE role = \'admin\' AND active = 1 AND id != $1', [excludeId]),
  },
  insertUser: {
    run: (id, email, name, password_hash, role, created_at) =>
      run(
        'INSERT INTO users (id, email, name, password_hash, role, active, created_at) VALUES ($1, $2, $3, $4, $5, 1, $6)',
        [id, email.toLowerCase(), name, password_hash, role, created_at]
      ),
  },
  updateUser: {
    run: (name, role, active, password_hash, id) =>
      run(
        'UPDATE users SET name = $1, role = $2, active = $3, password_hash = $4 WHERE id = $5',
        [name, role, active ? 1 : 0, password_hash, id]
      ),
  },
};

/**
 * File statements
 */
const fileStatements = {
  fileById: {
    get: (id) => get('SELECT * FROM files WHERE id = $1', [id]),
  },
  insertFile: {
    run: (params) =>
      run(
        `INSERT INTO files (id, type, customer_name, phone, address, kw, bank_name, bank_contact, notes, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [params.id, params.type, params.customer_name, params.phone, params.address, params.kw, params.bank_name, params.bank_contact, params.notes, params.created_by, params.created_at]
      ),
  },
  updateFile: {
    run: (params) =>
      run(
        `UPDATE files SET customer_name = $1, phone = $2, address = $3, kw = $4, bank_name = $5, bank_contact = $6, notes = $7 WHERE id = $8`,
        [params.customer_name, params.phone, params.address, params.kw, params.bank_name, params.bank_contact, params.notes, params.id]
      ),
  },
  deleteFile: {
    run: (id) => run('DELETE FROM files WHERE id = $1', [id]),
  },
};

/**
 * Stage statements
 */
const stageStatements = {
  stagesOfFile: {
    all: (fileId) => all('SELECT * FROM file_stages WHERE file_id = $1 ORDER BY position', [fileId]),
  },
  stageOf: {
    get: (fileId, stageKey) => get('SELECT * FROM file_stages WHERE file_id = $1 AND stage_key = $2', [fileId, stageKey]),
  },
  insertStage: {
    run: (id, fileId, stageKey, position, status, delayBy, statusSince, createdAt) =>
      run(
        `INSERT INTO file_stages (id, file_id, stage_key, position, status, delay_by, status_since, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, fileId, stageKey, position, status, delayBy, statusSince, createdAt, createdAt]
      ),
  },
  updateStage: {
    run: (status, delayBy, statusSince, updatedAt, updatedBy, stageId) =>
      run(
        `UPDATE file_stages SET status = $1, delay_by = $2, status_since = $3, updated_at = $4, updated_by = $5 WHERE id = $6`,
        [status, delayBy, statusSince, updatedAt, updatedBy, stageId]
      ),
  },
};

/**
 * Update statements
 */
const updateStatements = {
  updatesOfFile: {
    all: (fileId) => all('SELECT * FROM daily_updates WHERE file_id = $1 ORDER BY update_date DESC, created_at DESC', [fileId]),
  },
  insertUpdate: {
    run: (id, fileId, stageKey, updateDate, note, statusAfter, delayBy, userId, userName, createdAt) =>
      run(
        `INSERT INTO daily_updates (id, file_id, stage_key, update_date, note, status_after, delay_by, user_id, user_name, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, fileId, stageKey, updateDate, note, statusAfter, delayBy, userId, userName, createdAt]
      ),
  },
};

/**
 * Attachment statements
 */
const attachmentStatements = {
  getAttachments: {
    all: (fileId) => all('SELECT * FROM file_attachments WHERE file_id = $1 ORDER BY created_at DESC', [fileId]),
  },
  insertAttachment: {
    run: (id, fileId, originalName, storedName, mimeType, sizeBytes, uploadedBy, createdAt) =>
      run(
        `INSERT INTO file_attachments (id, file_id, original_name, stored_name, mime_type, size_bytes, uploaded_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, fileId, originalName, storedName, mimeType, sizeBytes, uploadedBy, createdAt]
      ),
  },
  deleteAttachment: {
    run: (id) => run('DELETE FROM file_attachments WHERE id = $1', [id]),
  },
};

/**
 * Filter statements
 */
const filterStatements = {
  getFilters: {
    all: (userId) => all('SELECT * FROM saved_filters WHERE user_id = $1 ORDER BY is_default DESC, created_at DESC', [userId]),
  },
  insertFilter: {
    run: (id, userId, name, filters, isDefault, createdAt) =>
      run(
        'INSERT INTO saved_filters (id, user_id, name, filters, is_default, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, userId, name, filters, isDefault, createdAt]
      ),
  },
  updateFilterDefault: {
    run: (userId) => run('UPDATE saved_filters SET is_default = 0 WHERE user_id = $1', [userId]),
  },
  deleteFilter: {
    run: (id, userId) => run('DELETE FROM saved_filters WHERE id = $1 AND user_id = $2', [id, userId]),
  },
};

/**
 * Preference statements
 */
const preferenceStatements = {
  getPreferences: {
    get: (userId) => get('SELECT * FROM user_preferences WHERE user_id = $1', [userId]),
  },
  upsertPreferences: {
    run: (userId, theme, language, timezone, density, notificationsEnabled, updatedAt) =>
      run(
        `INSERT INTO user_preferences (user_id, theme, language, timezone, density, notifications_enabled, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id) DO UPDATE SET
           theme = $2, language = $3, timezone = $4, density = $5, notifications_enabled = $6, updated_at = $7`,
        [userId, theme, language, timezone, density, notificationsEnabled, updatedAt]
      ),
  },
};

/**
 * Webhook statements
 */
const webhookStatements = {
  listWebhooks: {
    all: () => all('SELECT * FROM webhooks WHERE active = 1 ORDER BY created_at DESC'),
  },
  getWebhook: {
    get: (id) => get('SELECT * FROM webhooks WHERE id = $1', [id]),
  },
  getWebhookById: {
    get: (id) => get('SELECT * FROM webhooks WHERE id = $1', [id]),
  },
  createWebhook: {
    run: (id, url, events, secret, createdBy, createdAt) =>
      run(
        'INSERT INTO webhooks (id, url, events, secret, active, created_by, created_at) VALUES ($1, $2, $3, $4, 1, $5, $6)',
        [id, url, events, secret, createdBy, createdAt]
      ),
  },
  updateWebhook: {
    run: (id, url, events, active) =>
      run(
        'UPDATE webhooks SET url = $1, events = $2, active = $3 WHERE id = $4',
        [url, events, active ? 1 : 0, id]
      ),
  },
  deleteWebhook: {
    run: (id) => run('DELETE FROM webhooks WHERE id = $1', [id]),
  },
  getDeliveries: {
    all: (webhookId) => all('SELECT * FROM webhook_deliveries WHERE webhook_id = $1 ORDER BY created_at DESC', [webhookId]),
  },
  insertDelivery: {
    run: (id, webhookId, event, payload, attempt, createdAt) =>
      run(
        'INSERT INTO webhook_deliveries (id, webhook_id, event, payload, attempt, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, webhookId, event, payload, attempt, createdAt]
      ),
  },
  updateDelivery: {
    run: (id, responseStatus, responseBody, error, deliveredAt) =>
      run(
        'UPDATE webhook_deliveries SET response_status = $1, response_body = $2, error = $3, delivered_at = $4 WHERE id = $5',
        [responseStatus, responseBody, error, deliveredAt, id]
      ),
  },
  incrementFailure: {
    run: (id) => run('UPDATE webhooks SET failure_count = failure_count + 1 WHERE id = $1', [id]),
  },
  resetFailure: {
    run: (id) => run('UPDATE webhooks SET failure_count = 0, last_triggered_at = $1 WHERE id = $2', [nowIso(), id]),
  },
};

/**
 * Password Reset statements
 */
const passwordResetStatements = {
  insertPasswordReset: {
    run: (id, userId, tokenHash, expiresAt, createdAt) =>
      run(
        'INSERT INTO password_resets (id, user_id, token_hash, expires_at, used, created_at) VALUES ($1, $2, $3, $4, 0, $5)',
        [id, userId, tokenHash, expiresAt, createdAt]
      ),
  },
  getPasswordReset: {
    get: (tokenHash, now) => get(
      'SELECT * FROM password_resets WHERE token_hash = $1 AND expires_at > $2 AND used = 0',
      [tokenHash, now]
    ),
  },
  usePasswordReset: {
    run: (id) => run('UPDATE password_resets SET used = 1 WHERE id = $1', [id]),
  },
};

/**
 * Audit statements
 */
const auditStatements = {
  insertAudit: {
    run: (id, entityType, entityId, action, userId, userName, ip, userAgent, oldValues, newValues, createdAt) =>
      run(
        `INSERT INTO audit_log (id, entity_type, entity_id, action, user_id, user_name, ip, user_agent, old_values, new_values, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, entityType, entityId, action, userId, userName, ip, userAgent, oldValues, newValues, createdAt]
      ),
  },
  getAuditHistory: {
    all: (entityType, entityId, limit) => all(
      'SELECT * FROM audit_log WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at DESC LIMIT $3',
      [entityType, entityId, limit]
    ),
  },
};

/**
 * Data export statements
 */
const dataStatements = {
  allFiles: {
    all: () => all('SELECT * FROM files ORDER BY created_at DESC'),
  },
  allStages: {
    all: () => all('SELECT * FROM file_stages ORDER BY file_id, position'),
  },
  allUpdates: {
    all: () => all('SELECT * FROM daily_updates ORDER BY update_date DESC, created_at DESC'),
  },
};

/**
 * Combined statements object matching db.js interface
 */
const statements = {
  // Users
  userById: userStatements.userById,
  userByEmail: userStatements.userByEmail,
  userCount: userStatements.userCount,
  activeAdminsExcept: userStatements.activeAdminsExcept,
  insertUser: userStatements.insertUser,
  updateUser: userStatements.updateUser,

  // Files
  fileById: fileStatements.fileById,
  insertFile: fileStatements.insertFile,
  updateFile: fileStatements.updateFile,
  deleteFile: fileStatements.deleteFile,

  // Stages
  stagesOfFile: stageStatements.stagesOfFile,
  stageOf: stageStatements.stageOf,
  insertStage: stageStatements.insertStage,
  updateStage: stageStatements.updateStage,

  // Updates
  updatesOfFile: updateStatements.updatesOfFile,
  insertUpdate: updateStatements.insertUpdate,

  // Attachments
  getAttachments: attachmentStatements.getAttachments,
  insertAttachment: attachmentStatements.insertAttachment,
  deleteAttachment: attachmentStatements.deleteAttachment,

  // Filters
  getFilters: filterStatements.getFilters,
  insertFilter: filterStatements.insertFilter,
  updateFilterDefault: filterStatements.updateFilterDefault,
  deleteFilter: filterStatements.deleteFilter,

  // Preferences
  getPreferences: preferenceStatements.getPreferences,
  upsertPreferences: preferenceStatements.upsertPreferences,

  // Webhooks
  listWebhooks: webhookStatements.listWebhooks,
  getWebhook: webhookStatements.getWebhook,
  getWebhookById: webhookStatements.getWebhookById,
  createWebhook: webhookStatements.createWebhook,
  updateWebhook: webhookStatements.updateWebhook,
  deleteWebhook: webhookStatements.deleteWebhook,
  getDeliveries: webhookStatements.getDeliveries,
  insertDelivery: webhookStatements.insertDelivery,
  updateDelivery: webhookStatements.updateDelivery,
  incrementFailure: webhookStatements.incrementFailure,
  resetFailure: webhookStatements.resetFailure,

  // Password Resets
  insertPasswordReset: passwordResetStatements.insertPasswordReset,
  getPasswordReset: passwordResetStatements.getPasswordReset,
  usePasswordReset: passwordResetStatements.usePasswordReset,

  // Audit
  insertAudit: auditStatements.insertAudit,
  getAuditHistory: auditStatements.getAuditHistory,

  // Data export
  allFiles: dataStatements.allFiles,
  allStages: dataStatements.allStages,
  allUpdates: dataStatements.allUpdates,
};

module.exports = { statements, pool };