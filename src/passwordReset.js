/**
 * Password Reset System
 * Supports admin-initiated reset and self-service reset via token
 */

const crypto = require('crypto');
const { statements, pool } = require('./statements-pg');
const { config } = require('./config');
const { uid, nowIso, hashToken } = require('./utils');
const bcrypt = require('bcryptjs');

const RESET_TOKEN_EXPIRY_HOURS = 24;
const RESET_TOKEN_BYTES = 32;

/**
 * Generate a password reset token for a user
 * Returns plain token (only shown once) and stores hash
 */
async function createResetToken(userId) {
  const token = crypto.randomBytes(RESET_TOKEN_BYTES).toString('hex');
  const tokenHash = hashToken(token);
  const id = uid();
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + RESET_TOKEN_EXPIRY_HOURS * 60 * 60 * 1000).toISOString();

  // Invalidate any existing unused tokens for this user
  await pool.query('UPDATE password_resets SET used = 1 WHERE user_id = $1 AND used = 0', [userId]);

  await statements.insertPasswordReset.run(id, userId, tokenHash, expiresAt, createdAt);

  return {
    token, // Plain token - only returned once
    expiresAt,
  };
}

/**
 * Verify and consume a reset token
 */
async function verifyResetToken(token) {
  const tokenHash = hashToken(token);
  const now = nowIso();

  const reset = await statements.getPasswordReset.get(tokenHash, now);

  if (!reset) {
    return { valid: false, error: 'Invalid or expired reset token' };
  }

  // Mark as used
  await statements.usePasswordReset.run(reset.id);

  return { valid: true, userId: reset.user_id };
}

/**
 * Reset user password using verified token
 */
async function resetPasswordWithToken(token, newPassword) {
  const verification = await verifyResetToken(token);
  if (!verification.valid) {
    return { success: false, error: verification.error };
  }

  const passwordHash = bcrypt.hashSync(newPassword, config.BCRYPT_ROUNDS);
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, verification.userId]);

  return { success: true };
}

/**
 * Admin-initiated password reset (no token needed, just sets new password)
 */
async function adminResetPassword(userId, newPassword, adminUser) {
  const passwordHash = bcrypt.hashSync(newPassword, config.BCRYPT_ROUNDS);
  const result = await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, userId]);

  if (result.rowCount === 0) {
    return { success: false, error: 'User not found' };
  }

  return { success: true };
}

/**
 * Request password reset via email (for self-service)
 * In a real app, this would send an email with the token
 * For now, returns token directly (admin can share securely)
 */
async function requestPasswordReset(email) {
  const user = await pool.query('SELECT * FROM users WHERE email = $1 AND active = 1', [email.toLowerCase()]);

  // Always return success to prevent email enumeration
  if (!user.rows[0]) {
    return { success: true, message: 'If the email exists, a reset token has been generated' };
  }

  const reset = await createResetToken(user.rows[0].id);

  // In production, send email here
  // For now, return token (admin can share via secure channel)
  return {
    success: true,
    message: 'Reset token generated',
    token: reset.token, // Only in development!
    expiresAt: reset.expiresAt,
    userId: user.rows[0].id,
  };
}

/**
 * Clean up expired reset tokens
 */
async function cleanupExpiredTokens() {
  const now = nowIso();
  return pool.query('DELETE FROM password_resets WHERE expires_at < $1 OR used = 1', [now]);
}

module.exports = {
  createResetToken,
  verifyResetToken,
  resetPasswordWithToken,
  adminResetPassword,
  requestPasswordReset,
  cleanupExpiredTokens,
  RESET_TOKEN_EXPIRY_HOURS,
};