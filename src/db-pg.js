/**
 * PostgreSQL Database Layer for Neon
 * Replaces better-sqlite3 with pg pool
 */
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('Unexpected PG pool error:', err);
});

// Test connection on startup
pool.query('SELECT NOW()')
  .then(r => console.log('PostgreSQL connected:', r.rows[0].now))
  .catch(err => console.error('PG connection failed:', err.message));

/**
 * Run a query that modifies data (INSERT, UPDATE, DELETE)
 * Returns { changes, lastInsertRowid }
 */
async function run(sql, params = []) {
  const result = await pool.query(sql, params);
  return {
    changes: result.rowCount,
    lastInsertRowid: result.rows[0]?.id,
  };
}

/**
 * Get single row
 */
async function get(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0];
}

/**
 * Get all rows
 */
async function all(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows;
}

/**
 * Execute raw SQL (DDL, etc)
 */
async function exec(sql) {
  const result = await pool.query(sql);
  return { changes: result.rowCount };
}

/**
 * Transaction helper
 */
async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn({
      run: (sql, params) => client.query(sql, params).then(r => ({ changes: r.rowCount, lastInsertRowid: r.rows[0]?.id })),
      get: (sql, params) => client.query(sql, params).then(r => r.rows[0]),
      all: (sql, params) => client.query(sql, params).then(r => r.rows),
    });
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Initialize all tables
 */
async function init() {
  // Users table
  await exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  `);

  // Files table
  await exec(`
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('loan', 'cash')),
      customer_name TEXT NOT NULL,
      phone TEXT,
      address TEXT,
      kw REAL,
      bank_name TEXT,
      bank_contact TEXT,
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_files_type ON files(type);
    CREATE INDEX IF NOT EXISTS idx_files_created ON files(created_at DESC);
  `);

  // File stages table
  await exec(`
    CREATE TABLE IF NOT EXISTS file_stages (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      stage_key TEXT NOT NULL,
      position INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'done', 'stuck')),
      delay_by TEXT,
      status_since TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_stages_file ON file_stages(file_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_stages_file_key ON file_stages(file_id, stage_key);
  `);

  // Daily updates table
  await exec(`
    CREATE TABLE IF NOT EXISTS daily_updates (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      stage_key TEXT NOT NULL,
      update_date TEXT NOT NULL,
      note TEXT,
      status_after TEXT NOT NULL CHECK (status_after IN ('pending', 'in_progress', 'done', 'stuck')),
      delay_by TEXT,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_updates_file ON daily_updates(file_id);
    CREATE INDEX IF NOT EXISTS idx_updates_date ON daily_updates(update_date DESC);
  `);

  // Attachments table
  await exec(`
    CREATE TABLE IF NOT EXISTS file_attachments (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attachments_file ON file_attachments(file_id);
  `);

  // Saved filters
  await exec(`
    CREATE TABLE IF NOT EXISTS saved_filters (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      filters TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  // User preferences
  await exec(`
    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      theme TEXT NOT NULL DEFAULT 'system',
      language TEXT NOT NULL DEFAULT 'hi',
      timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      density TEXT NOT NULL DEFAULT 'comfortable',
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
  `);

  // Webhooks
  await exec(`
    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      events TEXT NOT NULL,
      secret TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_triggered_at TEXT,
      failure_count INTEGER NOT NULL DEFAULT 0
    );
  `);

  // Webhook deliveries
  await exec(`
    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id TEXT PRIMARY KEY,
      webhook_id TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      payload TEXT NOT NULL,
      response_status INTEGER,
      response_body TEXT,
      error TEXT,
      attempt INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      delivered_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_deliveries_webhook ON webhook_deliveries(webhook_id);
  `);

  // Audit log
  await exec(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      user_id TEXT,
      user_name TEXT,
      ip TEXT,
      user_agent TEXT,
      old_values TEXT,
      new_values TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
  `);

  // Password resets
  await exec(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
    CREATE INDEX IF NOT EXISTS idx_password_resets_token ON password_resets(token_hash);
  `);

  console.log('All tables initialized');
}

module.exports = {
  pool,
  run,
  get,
  all,
  exec,
  transaction,
  init,
};