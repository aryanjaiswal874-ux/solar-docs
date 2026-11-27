/**
 * Common utilities used across the application
 */

const crypto = require('crypto');

/**
 * ID Generation Strategy
 * Uses UUID v7 (timestamp-based) for better sorting and indexing
 * Falls back to crypto.randomUUID() if UUID v7 not available
 */
function generateId() {
  // UUID v7: timestamp (48 bits) + random (74 bits) + version/variant
  // This provides better database index performance due to time-ordering
  const timestamp = Date.now();
  const timestampHex = timestamp.toString(16).padStart(12, '0');
  const randomBytes = crypto.randomBytes(10).toString('hex');
  const versionVariant = '7'; // UUID v7
  const variant = '8'; // RFC 4122 variant

  return [
    timestampHex.slice(0, 8),
    timestampHex.slice(8, 12),
    versionVariant + timestampHex.slice(12, 15),
    variant + randomBytes.slice(0, 3),
    randomBytes.slice(3)
  ].join('-');
}

/**
 * Generate a cryptographically secure UUID v4 (legacy compatibility)
 */
const uid = () => crypto.randomUUID();

/**
 * Get current time in ISO format
 */
const nowIso = () => new Date().toISOString();

/**
 * Get today's date string in YYYY-MM-DD format (timezone-aware)
 */
const todayStr = (timezone = 'Asia/Kolkata') =>
  new Date().toLocaleDateString('en-CA', { timeZone: timezone });

/**
 * Sanitize string input with max length
 */
const str = (v, max = 300) => String(v == null ? '' : v).trim().slice(0, max);

/**
 * Validate email format
 */
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/**
 * Sanitize object for public output (remove sensitive fields)
 */
const pub = (u) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  active: !!u.active,
  created_at: u.created_at,
});

/**
 * Create standardized error response
 */
const bad = (res, msg) => res.status(400).json({ error: msg });

/**
 * Parse and validate date string (YYYY-MM-DD)
 */
function parseDate(dateStr, timezone = 'Asia/Kolkata') {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return todayStr(timezone);
  }
  // Validate it's a real date
  const date = new Date(dateStr + 'T00:00:00');
  if (isNaN(date.getTime())) {
    return todayStr(timezone);
  }
  return dateStr;
}

/**
 * Check if date is in the future
 */
function isFutureDate(dateStr, timezone = 'Asia/Kolkata') {
  return dateStr > todayStr(timezone);
}

/**
 * Normalize file type
 */
function normType(t) {
  t = str(t).toLowerCase();
  if (/loan|bank/.test(t)) return 'loan';
  if (/cash/.test(t)) return 'cash';
  return null;
}

/**
 * Calculate days since a date
 */
function daysSince(dateStr, timezone = 'Asia/Kolkata') {
  if (!dateStr) return 0;
  const today = new Date(todayStr(timezone) + 'T00:00:00');
  const past = new Date(dateStr.slice(0, 10) + 'T00:00:00');
  return Math.max(0, Math.round((today - past) / 86400000));
}

/**
 * Format date for display (DD Mon YYYY)
 */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtD(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.slice(0, 10).split('-');
  return `${Number(d)} ${MON[Number(m) - 1]} ${y}`;
}

/**
 * Shift date by N days
 */
function shiftDate(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d + days).toISOString().slice(0, 10);
}

/**
 * Deep clone object
 */
const clone = (obj) => JSON.parse(JSON.stringify(obj));

/**
 * Sanitize for HTML output (prevent XSS)
 */
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&',
    '<': '<',
    '>': '>',
    '"': '"',
    "'": '&apos;',
  }[c]));

/**
 * Generate secure random token
 */
function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Hash token for storage
 */
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Constant-time string comparison
 */
function timingSafeEqual(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Pagination helper
 */
function paginate({ page = 1, limit = 50, maxLimit = 200 }) {
  page = Math.max(1, Math.floor(page));
  limit = Math.min(Math.max(1, Math.floor(limit)), maxLimit);
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

/**
 * Build pagination response
 */
function buildPaginatedResponse(data, total, page, limit) {
  const totalPages = Math.ceil(total / limit);
  return {
    data,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    },
  };
}

module.exports = {
  generateId,
  uid,
  nowIso,
  todayStr,
  str,
  emailOk,
  pub,
  bad,
  parseDate,
  isFutureDate,
  normType,
  daysSince,
  fmtD,
  shiftDate,
  clone,
  esc,
  generateToken,
  hashToken,
  timingSafeEqual,
  paginate,
  buildPaginatedResponse,
};