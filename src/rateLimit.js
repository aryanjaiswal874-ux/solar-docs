/**
 * Rate limiting middleware with in-memory and Redis support
 * Handles login brute-force, API rate limiting, and per-user limits
 */

const { config } = require('./config');
const crypto = require('crypto');

let redisClient = null;
let useRedis = false;

// In-memory stores (for single instance or development)
const stores = {
  global: new Map(),      // General API rate limiting
  login: new Map(),       // Login brute-force protection
  user: new Map(),        // Per-user API limits
};

/**
 * Initialize Redis connection if configured
 */
function initRedis() {
  if (config.REDIS_URL) {
    try {
      // Dynamic import to avoid requiring redis if not used
      const { createClient } = require('redis');
      redisClient = createClient({ url: config.REDIS_URL });
      redisClient.on('error', (err) => console.error('Redis rate limit error:', err.message));
      redisClient.connect().catch(err => console.error('Redis connect failed:', err.message));
      useRedis = true;
      console.log('✅ Redis rate limiting enabled');
    } catch (e) {
      console.warn('⚠️  Redis not available, falling back to in-memory rate limiting');
      useRedis = false;
    }
  }
}

/**
 * Clean expired entries from a store
 */
function cleanStore(store, windowMs) {
  const now = Date.now();
  for (const [key, value] of store.entries()) {
    if (value.reset < now) {
      store.delete(key);
    }
  }
}

/**
 * Get or create rate limit entry (in-memory)
 */
function getOrCreateEntry(store, key, windowMs, maxRequests) {
  const now = Date.now();
  let entry = store.get(key);

  if (!entry || entry.reset < now) {
    entry = {
      count: 0,
      reset: now + windowMs,
    };
    store.set(key, entry);
  }

  return entry;
}

/**
 * Create in-memory rate limiter (singleton)
 */
function createMemoryLimiter({ windowMs, maxRequests, keyPrefix = '' }) {
  const store = new Map();

  // Cleanup interval
  const cleanupInterval = setInterval(() => cleanStore(store, windowMs), windowMs);
  cleanupInterval.unref();

  return {
    check: (key) => {
      const fullKey = keyPrefix + key;
      const entry = getOrCreateEntry(store, fullKey, windowMs, maxRequests);
      entry.count++;
      return {
        allowed: entry.count <= maxRequests,
        remaining: Math.max(0, maxRequests - entry.count),
        reset: entry.reset,
        total: maxRequests,
      };
    },
    reset: (key) => {
      store.delete(keyPrefix + key);
    },
    get: (key) => {
      const entry = store.get(keyPrefix + key);
      if (!entry) return null;
      return {
        count: entry.count,
        remaining: Math.max(0, maxRequests - entry.count),
        reset: entry.reset,
      };
    },
  };
}

// Pre-create memory limiters as singletons
const memoryLimiters = {
  global: createMemoryLimiter({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    maxRequests: config.RATE_LIMIT_MAX_REQUESTS,
    keyPrefix: 'global:',
  }),
  login: createMemoryLimiter({
    windowMs: config.LOGIN_RATE_LIMIT_WINDOW_MS,
    maxRequests: config.LOGIN_RATE_LIMIT_MAX,
    keyPrefix: 'login:',
  }),
  user: createMemoryLimiter({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    maxRequests: config.RATE_LIMIT_MAX_REQUESTS * 2,
    keyPrefix: 'user:',
  }),
};

/**
 * Redis-based rate limiter
 */
function createRedisLimiter({ windowMs, maxRequests, keyPrefix = '', type = 'global' }) {
  const windowSec = Math.ceil(windowMs / 1000);
  const memoryLimiter = memoryLimiters[type];

  return {
    async check(key) {
      if (!useRedis || !redisClient?.isOpen) {
        // Fallback to in-memory (singleton)
        return memoryLimiter.check(key);
      }

      const fullKey = `ratelimit:${keyPrefix}${key}`;
      const now = Math.floor(Date.now() / 1000);
      const windowStart = now - windowSec;

      try {
        // Use Redis sorted set with timestamps as scores
        const multi = redisClient.multi();
        multi.zRemRangeByScore(fullKey, 0, windowStart);
        multi.zAdd(fullKey, { score: now, value: `${now}:${crypto.randomBytes(4).toString('hex')}` });
        multi.zCard(fullKey);
        multi.expire(fullKey, windowSec);
        const results = await multi.exec();

        const count = results[2];
        return {
          allowed: count <= maxRequests,
          remaining: Math.max(0, maxRequests - count),
          reset: (now + windowSec) * 1000,
          total: maxRequests,
        };
      } catch (err) {
        console.error('Redis rate limit error, falling back:', err.message);
        return memoryLimiter.check(key);
      }
    },

    async reset(key) {
      if (!useRedis || !redisClient?.isOpen) {
        return memoryLimiter.reset(key);
      }
      const fullKey = `ratelimit:${keyPrefix}${key}`;
      await redisClient.del(fullKey);
    },

    async get(key) {
      if (!useRedis || !redisClient?.isOpen) {
        return memoryLimiter.get(key);
      }
      const fullKey = `ratelimit:${keyPrefix}${key}`;
      const now = Math.floor(Date.now() / 1000);
      const windowStart = now - windowSec;
      try {
        await redisClient.zRemRangeByScore(fullKey, 0, windowStart);
        const count = await redisClient.zCard(fullKey);
        return {
          count,
          remaining: Math.max(0, maxRequests - count),
          reset: (now + windowSec) * 1000,
        };
      } catch (err) {
        console.error('Redis rate limit get error:', err.message);
        return null;
      }
    },
  };
}

// Initialize Redis if configured
initRedis();

// Create limiters (will use Redis if available, otherwise in-memory)
const globalLimiter = createRedisLimiter({
  windowMs: config.RATE_LIMIT_WINDOW_MS,
  maxRequests: config.RATE_LIMIT_MAX_REQUESTS,
  keyPrefix: 'global:',
  type: 'global',
});

const loginLimiter = createRedisLimiter({
  windowMs: config.LOGIN_RATE_LIMIT_WINDOW_MS,
  maxRequests: config.LOGIN_RATE_LIMIT_MAX,
  keyPrefix: 'login:',
  type: 'login',
});

const userLimiter = createRedisLimiter({
  windowMs: config.RATE_LIMIT_WINDOW_MS,
  maxRequests: config.RATE_LIMIT_MAX_REQUESTS * 2, // Higher limit for authenticated users
  keyPrefix: 'user:',
  type: 'user',
});

/**
 * Express middleware for global rate limiting
 */
async function globalRateLimit(req, res, next) {
  // Skip for health checks
  if (req.path === '/health' || req.path === '/health/live' || req.path === '/health/ready') {
    return next();
  }

  const key = req.ip || 'unknown';
  const result = await globalLimiter.check(key);

  setRateLimitHeaders(res, result);

  if (!result.allowed) {
    return res.status(429).json({
      error: 'Too many requests. Please try again later.',
      retryAfter: Math.ceil((result.reset - Date.now()) / 1000),
    });
  }

  next();
}

/**
 * Express middleware for login rate limiting
 */
async function loginRateLimit(req, res, next) {
  const email = (req.body?.email || '').toLowerCase();
  const key = `${req.ip}|${email}`;
  const result = await loginLimiter.check(key);

  setRateLimitHeaders(res, result, 'login');

  if (!result.allowed) {
    return res.status(429).json({
      error: 'Too many login attempts. Please try again in 10 minutes.',
      retryAfter: Math.ceil((result.reset - Date.now()) / 1000),
    });
  }

  next();
}

/**
 * Express middleware for per-user rate limiting (authenticated routes)
 */
async function userRateLimit(req, res, next) {
  if (!req.user?.id) return next();

  const key = req.user.id;
  const result = await userLimiter.check(key);

  setRateLimitHeaders(res, result, 'user');

  if (!result.allowed) {
    return res.status(429).json({
      error: 'Rate limit exceeded. Please slow down.',
      retryAfter: Math.ceil((result.reset - Date.now()) / 1000),
    });
  }

  next();
}

/**
 * Set standard rate limit headers
 */
function setRateLimitHeaders(res, result, scope = 'global') {
  res.set({
    'X-RateLimit-Limit': result.total,
    'X-RateLimit-Remaining': result.remaining,
    'X-RateLimit-Reset': Math.ceil(result.reset / 1000),
    'X-RateLimit-Scope': scope,
  });
}

/**
 * Check if login is limited (for explicit checking)
 */
async function isLoginLimited(ip, email) {
  const key = `${ip}|${email.toLowerCase()}`;
  const result = await loginLimiter.get(key);
  return result ? result.remaining === 0 : false;
}

/**
 * Reset login attempts (e.g., after successful login)
 */
async function resetLoginAttempts(ip, email) {
  const key = `${ip}|${email.toLowerCase()}`;
  await loginLimiter.reset(key);
}

/**
 * Get login attempt status
 */
async function getLoginAttemptStatus(ip, email) {
  const key = `${ip}|${email.toLowerCase()}`;
  return await loginLimiter.get(key);
}

/**
 * Graceful shutdown
 */
async function shutdown() {
  if (redisClient?.isOpen) {
    await redisClient.quit();
  }
}

module.exports = {
  globalRateLimit,
  loginRateLimit,
  userRateLimit,
  isLoginLimited,
  resetLoginAttempts,
  getLoginAttemptStatus,
  shutdown,
  // For testing
  _stores: stores,
  _limiters: { globalLimiter, loginLimiter, userLimiter },
  _useRedis: () => useRedis,
};