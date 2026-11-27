/**
 * Database initialization with migrations and audit logging
 * Uses better-sqlite3 with WAL mode for concurrency
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { config } = require('./config');

const DATA_DIR = config.DATA_DIR;
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'solar.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

/**
 * Migration system - runs sequentially on startup
 */
const MIGRATIONS = [
  // Migration 1: Initial schema
  `
  create table if not exists users (
    id text primary key,
    email text not null unique,
    name text not null,
    password_hash text not null,
    role text not null default 'member' check (role in ('admin','member')),
    active integer not null default 1,
    created_at text not null
  );

  create table if not exists files (
    id text primary key,
    customer_name text not null,
    phone text,
    address text,
    kw real,
    type text not null check (type in ('loan','cash')),
    bank_name text,
    bank_contact text,
    notes text,
    created_by text,
    created_at text not null
  );

  create table if not exists file_stages (
    id text primary key,
    file_id text not null references files(id) on delete cascade,
    stage_key text not null,
    position integer not null,
    status text not null default 'pending' check (status in ('pending','in_progress','done','stuck')),
    delay_by text,
    status_since text not null,
    updated_at text not null,
    updated_by text,
    unique (file_id, stage_key)
  );

  create table if not exists daily_updates (
    id text primary key,
    file_id text not null references files(id) on delete cascade,
    stage_key text not null,
    update_date text not null,
    note text not null,
    status_after text not null check (status_after in ('pending','in_progress','done','stuck')),
    delay_by text,
    user_id text,
    user_name text,
    created_at text not null
  );

  create index if not exists idx_stages_file on file_stages(file_id);
  create index if not exists idx_updates_file on daily_updates(file_id);
  create index if not exists idx_updates_date on daily_updates(update_date);
  `,

  // Migration 2: Audit log table
  `
  create table if not exists audit_log (
    id text primary key,
    entity_type text not null,        -- 'file', 'stage', 'user', 'update'
    entity_id text not null,
    action text not null,             -- 'create', 'update', 'delete', 'login', 'logout'
    user_id text,
    user_name text,
    ip_address text,
    user_agent text,
    old_values text,                  -- JSON
    new_values text,                  -- JSON
    created_at text not null
  );

  create index if not exists idx_audit_entity on audit_log(entity_type, entity_id);
  create index if not exists idx_audit_user on audit_log(user_id);
  create index if not exists idx_audit_date on audit_log(created_at);
  `,

  // Migration 3: Password reset tokens
  `
  create table if not exists password_resets (
    id text primary key,
    user_id text not null references users(id) on delete cascade,
    token_hash text not null,
    expires_at text not null,
    used integer not null default 0,
    created_at text not null
  );

  create index if not exists idx_pwreset_user on password_resets(user_id);
  create index if not exists idx_pwreset_token on password_resets(token_hash);
  `,

  // Migration 4: File attachments
  `
  create table if not exists file_attachments (
    id text primary key,
    file_id text not null references files(id) on delete cascade,
    original_name text not null,
    stored_name text not null,
    mime_type text not null,
    size_bytes integer not null,
    uploaded_by text,
    uploaded_at text not null
  );

  create index if not exists idx_attachments_file on file_attachments(file_id);
  `,

  // Migration 5: User preferences
  `
  create table if not exists user_preferences (
    user_id text primary key references users(id) on delete cascade,
    theme text default 'system',      -- 'light', 'dark', 'system'
    language text default 'hi',       -- 'hi', 'en'
    timezone text default 'Asia/Kolkata',
    density text default 'comfortable', -- 'compact', 'comfortable', 'spacious'
    notifications_enabled integer default 1,
    updated_at text not null
  );
  `,

  // Migration 6: Webhooks
  `
  create table if not exists webhooks (
    id text primary key,
    url text not null,
    secret text not null,
    events text not null,             -- JSON array of event names
    active integer not null default 1,
    created_by text,
    created_at text not null,
    last_triggered_at text,
    failure_count integer default 0
  );

  create table if not exists webhook_deliveries (
    id text primary key,
    webhook_id text not null references webhooks(id) on delete cascade,
    event text not null,
    payload text not null,            -- JSON
    response_status integer,
    response_body text,
    attempt integer not null,
    created_at text not null,
    succeeded integer not null default 0
  );

  create index if not exists idx_webhook_deliveries_webhook on webhook_deliveries(webhook_id);
  create index if not exists idx_webhook_deliveries_date on webhook_deliveries(created_at);
  `,

  // Migration 7: Saved filters
  `
  create table if not exists saved_filters (
    id text primary key,
    user_id text not null references users(id) on delete cascade,
    name text not null,
    filters text not null,            -- JSON
    is_default integer default 0,
    created_at text not null
  );

  create index if not exists idx_saved_filters_user on saved_filters(user_id);
  `,
];

/**
 * Run all pending migrations
 */
function runMigrations() {
  // Create migrations table if not exists
  db.exec(`
    create table if not exists schema_migrations (
      version integer primary key,
      applied_at text not null
    );
  `);

  const applied = new Set(
    db.prepare('select version from schema_migrations').all().map(r => r.version)
  );

  for (let i = 0; i < MIGRATIONS.length; i++) {
    const version = i + 1;
    if (!applied.has(version)) {
      console.log(`🔄 Running migration ${version}...`);
      db.exec(MIGRATIONS[i]);
      db.prepare('insert into schema_migrations (version, applied_at) values (?, ?)')
        .run(version, new Date().toISOString());
      console.log(`✅ Migration ${version} applied`);
    }
  }
}

// Run migrations on module load
runMigrations();

/**
 * Prepared statements for common operations
 */
const statements = {
  // Users
  userById: db.prepare('select * from users where id = ?'),
  userByEmail: db.prepare('select * from users where email = ?'),
  userCount: db.prepare('select count(*) as n from users'),
  activeAdminsExcept: db.prepare("select count(*) as n from users where role = 'admin' and active = 1 and id != ?"),
  insertUser: db.prepare('insert into users (id,email,name,password_hash,role,active,created_at) values (?,?,?,?,?,1,?)'),
  updateUser: db.prepare('update users set name=?, role=?, active=?, password_hash=? where id=?'),

  // Files
  fileById: db.prepare('select * from files where id = ?'),
  fileByIdWithStages: db.prepare(`
    select f.*,
      group_concat(fs.stage_key || ':' || fs.status || ':' || coalesce(fs.delay_by,'') || ':' || fs.status_since || ':' || fs.updated_at || ':' || coalesce(fs.updated_by,''), '|') as stages_data
    from files f
    left join file_stages fs on f.id = fs.file_id
    where f.id = ?
    group by f.id
  `),
  insertFile: db.prepare('insert into files (id,customer_name,phone,address,kw,type,bank_name,bank_contact,notes,created_by,created_at) values (@id,@customer_name,@phone,@address,@kw,@type,@bank_name,@bank_contact,@notes,@created_by,@created_at)'),
  updateFile: db.prepare('update files set customer_name=@customer_name, phone=@phone, address=@address, kw=@kw, bank_name=@bank_name, bank_contact=@bank_contact, notes=@notes where id=@id'),
  deleteFile: db.prepare('delete from files where id = ?'),
  listFiles: db.prepare('select * from files order by created_at desc, id limit ? offset ?'),
  countFiles: db.prepare('select count(*) as n from files'),

  // Stages
  insertStage: db.prepare('insert into file_stages (id,file_id,stage_key,position,status,delay_by,status_since,updated_at) values (?,?,?,?,?,?,?,?)'),
  stageOf: db.prepare('select * from file_stages where file_id = ? and stage_key = ?'),
  stagesOfFile: db.prepare('select * from file_stages where file_id = ? order by position'),
  updateStage: db.prepare('update file_stages set status=?, delay_by=?, status_since=?, updated_at=?, updated_by=? where id=?'),

  // Updates
  insertUpdate: db.prepare('insert into daily_updates (id,file_id,stage_key,update_date,note,status_after,delay_by,user_id,user_name,created_at) values (?,?,?,?,?,?,?,?,?,?)'),
  updatesOfFile: db.prepare('select * from daily_updates where file_id = ? order by update_date desc, created_at desc'),
  updatesByDate: db.prepare('select * from daily_updates where update_date = ? order by created_at desc'),

  // Audit Log
  insertAudit: db.prepare('insert into audit_log (id,entity_type,entity_id,action,user_id,user_name,ip_address,user_agent,old_values,new_values,created_at) values (?,?,?,?,?,?,?,?,?,?,?)'),
  getAuditLog: db.prepare('select * from audit_log where entity_type = ? and entity_id = ? order by created_at desc limit ?'),

  // Password Resets
  insertPasswordReset: db.prepare('insert into password_resets (id,user_id,token_hash,expires_at,created_at) values (?,?,?,?,?)'),
  getPasswordReset: db.prepare('select * from password_resets where token_hash = ? and used = 0 and expires_at > ?'),
  usePasswordReset: db.prepare('update password_resets set used = 1 where id = ?'),

  // Attachments
  insertAttachment: db.prepare('insert into file_attachments (id,file_id,original_name,stored_name,mime_type,size_bytes,uploaded_by,uploaded_at) values (?,?,?,?,?,?,?,?)'),
  getAttachments: db.prepare('select * from file_attachments where file_id = ? order by uploaded_at desc'),
  deleteAttachment: db.prepare('delete from file_attachments where id = ?'),

  // User Preferences
  getPreferences: db.prepare('select * from user_preferences where user_id = ?'),
  upsertPreferences: db.prepare(`
    insert into user_preferences (user_id,theme,language,timezone,density,notifications_enabled,updated_at)
    values (?,?,?,?,?,?,?)
    on conflict(user_id) do update set
      theme=excluded.theme,
      language=excluded.language,
      timezone=excluded.timezone,
      density=excluded.density,
      notifications_enabled=excluded.notifications_enabled,
      updated_at=excluded.updated_at
  `),

  // Webhooks
  insertWebhook: db.prepare('insert into webhooks (id,url,secret,events,active,created_by,created_at) values (?,?,?,?,?,?,?)'),
  getWebhooks: db.prepare('select * from webhooks where active = 1'),
  getWebhookById: db.prepare('select * from webhooks where id = ?'),
  updateWebhook: db.prepare('update webhooks set url=?, secret=?, events=?, active=?, failure_count=? where id=?'),
  deleteWebhook: db.prepare('delete from webhooks where id = ?'),
  insertWebhookDelivery: db.prepare('insert into webhook_deliveries (id,webhook_id,event,payload,response_status,response_body,attempt,created_at,succeeded) values (?,?,?,?,?,?,?,?,?)'),

  // Saved Filters
  insertSavedFilter: db.prepare('insert into saved_filters (id,user_id,name,filters,is_default,created_at) values (?,?,?,?,?,?)'),
  getSavedFilters: db.prepare('select * from saved_filters where user_id = ? order by is_default desc, created_at desc'),
  deleteSavedFilter: db.prepare('delete from saved_filters where id = ? and user_id = ?'),

  // Backup cleanup
  deleteOldBackups: db.prepare(`delete from audit_log where created_at < datetime('now', ?)`),
};

module.exports = { db, DATA_DIR, statements };