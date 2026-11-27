/**
 * Centralized configuration with validation
 * All environment variables validated at startup
 */

const { z } = require('zod');

const EnvSchema = z.object({
  // Server
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),

  // Database
  DATABASE_URL: z.string().url().optional(), // PostgreSQL connection string (Neon, etc.)
  DATA_DIR: z.string().default('./data'),

  // Auth
  JWT_SECRET: z.string().min(32).optional(), // Auto-generated if not provided
  JWT_EXPIRES_IN: z.string().default('30d'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),

  // Rate Limiting
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000), // 15 min
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(100),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(10 * 60 * 1000),

  // Security
  CSRF_SECRET: z.string().min(32).optional(), // Auto-generated if not provided
  TRUST_PROXY: z.coerce.boolean().default(true),

  // CORS
  CORS_ORIGIN: z.string().default('*'), // Comma-separated list or *

  // Timezone
  TZ_NAME: z.string().default('Asia/Kolkata'),

  // Logging
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  LOG_PRETTY: z.coerce.boolean().default(false),

  // Backup
  BACKUP_RETENTION_DAYS: z.coerce.number().int().positive().default(30),

  // Pagination
  DEFAULT_PAGE_SIZE: z.coerce.number().int().positive().max(500).default(50),
  MAX_PAGE_SIZE: z.coerce.number().int().positive().max(1000).default(200),

  // File Upload
  MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(10),
  UPLOAD_DIR: z.string().default('./uploads'),

  // Webhooks
  WEBHOOK_SECRET: z.string().optional(),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  // Redis (optional - for multi-instance rate limiting)
  REDIS_URL: z.string().url().optional(),
});

function loadConfig() {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error('❌ Invalid configuration:');
    parsed.error.issues.forEach(issue => {
      console.error(`  ${issue.path.join('.')}: ${issue.message}`);
    });
    process.exit(1);
  }
  return parsed.data;
}

const config = loadConfig();

// Generate secrets if not provided (development only)
if (!config.JWT_SECRET) {
  const crypto = require('crypto');
  config.JWT_SECRET = crypto.randomBytes(64).toString('hex');
  if (config.NODE_ENV === 'production') {
    console.warn('⚠️  JWT_SECRET not set in production! Using generated secret (will invalidate tokens on restart).');
  }
}

if (!config.CSRF_SECRET) {
  const crypto = require('crypto');
  config.CSRF_SECRET = crypto.randomBytes(64).toString('hex');
  if (config.NODE_ENV === 'production') {
    console.warn('⚠️  CSRF_SECRET not set in production! Using generated secret.');
  }
}

module.exports = { config, EnvSchema };