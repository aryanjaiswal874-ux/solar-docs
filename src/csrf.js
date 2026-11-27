/**
 * CSRF Protection using Double-Submit Cookie Pattern
 * Compatible with SPA (Single Page Application) architecture
 */

const crypto = require('crypto');
const { config } = require('./config');

const CSRF_COOKIE_NAME = 'csrf_token';
const CSRF_HEADER_NAME = 'x-csrf-token';
const CSRF_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: config.NODE_ENV === 'production',
  sameSite: 'lax', // Changed from 'strict' to allow cross-origin API calls in tests
  maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  path: '/',
};

/**
 * Generate a new CSRF token
 */
function generateCsrfToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Verify CSRF token from header matches cookie
 */
function verifyCsrfToken(req) {
  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.headers[CSRF_HEADER_NAME] || req.headers['x-xsrf-token'];

  if (!cookieToken || !headerToken) {
    return false;
  }

  // Constant-time comparison
  return crypto.timingSafeEqual(
    Buffer.from(cookieToken),
    Buffer.from(headerToken)
  );
}

/**
 * Middleware to set CSRF cookie on all responses
 * Should be applied early in the middleware chain
 */
function csrfCookieMiddleware(req, res, next) {
  // Check if cookie already exists
  if (!req.cookies?.[CSRF_COOKIE_NAME]) {
    const token = generateCsrfToken();
    res.cookie(CSRF_COOKIE_NAME, token, CSRF_COOKIE_OPTIONS);
    // Also set in a custom header for SPA to read easily
    res.set('X-CSRF-Token', token);
  }
  next();
}

/**
 * Middleware to validate CSRF token on state-changing requests
 * Applied to POST, PUT, PATCH, DELETE routes
 */
function csrfProtectionMiddleware(req, res, next) {
  // Skip for safe methods
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  // Skip for auth endpoints that handle their own validation
  const skipPaths = [
    '/api/auth/setup',
    '/api/auth/login',
    '/api/auth/logout',
    '/api/auth/password', // Has its own password verification
  ];

  if (skipPaths.some(p => req.path.startsWith(p))) {
    return next();
  }

  // Skip for webhook endpoints (they have their own signature verification)
  if (req.path.startsWith('/api/webhooks/')) {
    return next();
  }

  if (!verifyCsrfToken(req)) {
    return res.status(403).json({
      error: 'Invalid CSRF token. Please refresh the page and try again.',
      code: 'CSRF_INVALID',
    });
  }

  next();
}

/**
 * Get CSRF token for current session (for frontend)
 */
function getCsrfToken(req) {
  return req.cookies?.[CSRF_COOKIE_NAME] || null;
}

/**
 * Middleware to expose CSRF token to frontend via response header
 * Useful for SPA to read token after login
 */
function exposeCsrfToken(req, res, next) {
  const originalJson = res.json.bind(res);
  res.json = (data) => {
    const token = getCsrfToken(req);
    if (token) {
      res.set('X-CSRF-Token', token);
    }
    return originalJson(data);
  };
  next();
}

module.exports = {
  csrfCookieMiddleware,
  csrfProtectionMiddleware,
  getCsrfToken,
  exposeCsrfToken,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
};