/**
 * Solar File Tracker - PostgreSQL Backend for Render + Vercel
 * API-only server (frontend served from Vercel)
 */
require('dotenv').config();

const path = require('path');
const fs = require('fs');
const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const pino = require('pino');
const pinoHttp = require('pino-http');

const { config } = require('./config');
const { statements, pool } = require('./statements-pg');
const { init } = require('./db-pg');
const { STAGES, FLOW, DELAY, STATUSES } = require('./stages');
const { logAudit, auditContext } = require('./audit');
const {
  validate,
  schemas,
  validateStageForFile,
  sanitizeInput,
} = require('./validation');
const {
  globalRateLimit,
  loginRateLimit,
  userRateLimit,
  resetLoginAttempts,
  shutdown: shutdownRateLimit,
} = require('./rateLimit');
const {
  csrfCookieMiddleware,
  csrfProtectionMiddleware,
  exposeCsrfToken,
} = require('./csrf');
const {
  createResetToken,
  verifyResetToken,
  resetPasswordWithToken,
  adminResetPassword,
  requestPasswordReset,
} = require('./passwordReset');
const {
  triggerWebhooks,
  createWebhook,
  getWebhook,
  listWebhooks,
  updateWebhook,
  deleteWebhook,
  getDeliveryHistory,
  WEBHOOK_EVENTS,
} = require('./webhooks');
const {
  uid,
  nowIso,
  todayStr,
  str,
  emailOk,
  pub,
  bad,
  normType,
  parseDate,
  isFutureDate,
  daysSince,
  fmtD,
  paginate,
  buildPaginatedResponse,
} = require('./utils');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const multer = require('multer');

// Logger setup
const logger = pino({
  level: config.LOG_LEVEL,
  transport: config.LOG_PRETTY
    ? { target: 'pino-pretty', options: { colorize: true } }
    : undefined,
});

const httpLogger = pinoHttp({ logger });

/* ---------- Auth Helpers ---------- */

function getSecret() {
  return config.JWT_SECRET;
}

const SECRET = getSecret();

const signToken = (u) => jwt.sign({ id: u.id }, SECRET, { expiresIn: config.JWT_EXPIRES_IN });

const auth = async (req, res, next) => {
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!tok) return res.status(401).json({ error: 'Please log in' });
  try {
    const p = jwt.verify(tok, SECRET);
    const u = await statements.userById.get(p.id);
    if (!u || !u.active) throw new Error('inactive');
    req.user = u;
    next();
  } catch (e) {
    res.status(401).json({ error: 'Session expired, please log in again' });
  }
};

const adminOnly = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'This action requires admin privileges' });

/* ---------- File Helpers ---------- */

function cleanFile(b) {
  const type = normType(b.type);
  if (!type) return { error: 'Type must be "loan" or "cash"' };
  const name = str(b.customer_name, 200);
  if (!name) return { error: 'Customer name is required' };
  const kwRaw = b.kw;
  let kw = null;
  if (kwRaw !== undefined && kwRaw !== null && kwRaw !== "") {
    kw = parseFloat(kwRaw);
    if (isNaN(kw) || kw <= 0) {
      return { error: 'kW must be a positive number' };
    }
  }
  return {
    value: {
      type,
      customer_name: name,
      phone: str(b.phone, 40),
      address: str(b.address, 300),
      kw: kw,
      bank_name: type === 'loan' ? str(b.bank_name, 150) : '',
      bank_contact: type === 'loan' ? str(b.bank_contact, 150) : '',
      notes: str(b.notes, 2000),
    },
  };
}

async function insertFile(v, user) {
  const id = uid();
  const now = nowIso();

  await statements.insertFile.run({ id, ...v, created_by: user.name, created_at: now });

  for (const [i, k] of FLOW[v.type].entries()) {
    await statements.insertStage.run(uid(), id, k, i, 'pending', null, now, now);
  }
  return statements.fileById.get(id);
}

/* ---------- Multer for file uploads ---------- */

const upload = multer({
  dest: config.UPLOAD_DIR,
  limits: { fileSize: config.MAX_FILE_SIZE_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only PDF, JPG, PNG, WebP allowed'));
  },
});

/* ---------- App Factory ---------- */

function createApp() {
  const app = express();

  // Trust proxy for correct IP detection behind reverse proxy
  app.set('trust proxy', config.TRUST_PROXY);

  // Disable X-Powered-By
  app.disable('x-powered-by');

  // Core middleware
  app.use(httpLogger);
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }));
  app.use(compression());

  // CORS for Vercel frontend
  const corsOrigins = config.CORS_ORIGIN === '*'
    ? true
    : config.CORS_ORIGIN.split(',').map(o => o.trim());
  app.use(cors({
    origin: corsOrigins,
    credentials: true,
  }));

  app.use(express.json({ limit: `${config.MAX_FILE_SIZE_MB}mb` }));
  app.use(express.urlencoded({ extended: true, limit: `${config.MAX_FILE_SIZE_MB}mb` }));
  app.use(cookieParser(config.CSRF_SECRET));

  // Security headers
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    });
    next();
  });

  // CSRF protection
  app.use(csrfCookieMiddleware);
  app.use(exposeCsrfToken);

  // Health checks (no auth)
  app.get('/health/live', (req, res) => {
    res.json({ status: 'alive', timestamp: nowIso() });
  });

  app.get('/health/ready', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ready', timestamp: nowIso(), database: 'connected' });
    } catch (e) {
      res.status(503).json({ status: 'not ready', timestamp: nowIso(), database: 'disconnected', error: e.message });
    }
  });

  app.get('/api/health', (req, res) => res.json({ ok: true, version: '2.0.0' }));

  /* ---------- API Versioning ---------- */

  const v1Router = express.Router();
  v1Router.use(globalRateLimit);
  v1Router.use(auth);

  app.use('/api/v1', v1Router);

  const apiRoute = (method, path, ...handlers) => {
    app[method](`/api${path}`, ...handlers);
    v1Router[method](path, ...handlers);
  };

  /* ---------- Config ---------- */

  apiRoute('get', '/config', (req, res) => res.json({ STAGES, FLOW, DELAY, STATUSES, TZ_NAME: config.TZ_NAME }));

  /* ---------- Auth Routes ---------- */

  apiRoute('get', '/auth/status', async (req, res) => {
    const count = await statements.userCount.get();
    res.json({ needsSetup: count.n === 0 });
  });

  app.post('/api/auth/setup', validate('setup'), async (req, res) => {
    const count = await statements.userCount.get();
    if (count.n > 0) {
      return res.status(403).json({ error: 'Setup already completed' });
    }
    const { name, email, password } = req.body;
    const id = uid();
    const hash = bcrypt.hashSync(password, config.BCRYPT_ROUNDS);
    await statements.insertUser.run(id, email, name, hash, 'admin', nowIso());
    const u = await statements.userById.get(id);

    logAudit({
      entityType: 'user',
      entityId: id,
      action: 'create',
      user: auditContext(req),
      newValues: pub(u),
    });

    res.json({ token: signToken(u), user: pub(u) });
  });

  app.post('/api/auth/login', loginRateLimit, validate('login'), async (req, res) => {
    const { email, password } = req.body;
    const u = await statements.userByEmail.get(email);

    if (!u || !u.active || !bcrypt.compareSync(password, u.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    resetLoginAttempts(req.ip, email);

    logAudit({
      entityType: 'auth',
      entityId: u.id,
      action: 'login',
      user: auditContext(req),
    });

    res.json({ token: signToken(u), user: pub(u) });
  });

  apiRoute('post', '/auth/logout', auth, (req, res) => {
    logAudit({
      entityType: 'auth',
      entityId: req.user.id,
      action: 'logout',
      user: auditContext(req),
    });
    res.json({ ok: true });
  });

  apiRoute('get', '/auth/me', auth, (req, res) => res.json({ user: pub(req.user) }));

  apiRoute('post', '/auth/password', auth, validate('changePassword'), async (req, res) => {
    const { current, next } = req.body;
    if (!bcrypt.compareSync(current, req.user.password_hash)) {
      return bad(res, 'Current password is incorrect');
    }
    const hash = bcrypt.hashSync(next, config.BCRYPT_ROUNDS);
    await statements.updateUser.run(req.user.name, req.user.role, req.user.active, hash, req.user.id);

    logAudit({
      entityType: 'user',
      entityId: req.user.id,
      action: 'password_change',
      user: auditContext(req),
    });

    res.json({ ok: true });
  });

  // Password reset request (self-service)
  apiRoute('post', '/auth/password-reset/request', validate('requestPasswordReset'), async (req, res) => {
    const result = await requestPasswordReset(req.body.email);
    const response = { success: result.success, message: result.message };
    if (config.NODE_ENV !== 'production') {
      response.token = result.token;
      response.expiresAt = result.expiresAt;
    }
    res.json(response);
  });

  // Password reset confirm
  apiRoute('post', '/auth/password-reset/confirm', validate('confirmPasswordReset'), async (req, res) => {
    const { token, password } = req.body;
    const result = await resetPasswordWithToken(token, password);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json({ ok: true, message: 'Password reset successful' });
  });

  /* ---------- User Management (Admin) ---------- */

  apiRoute('get', '/users', auth, adminOnly, userRateLimit, async (req, res) => {
    const { page, limit, offset } = paginate(req.query);
    const users = await pool.query('SELECT * FROM users ORDER BY created_at LIMIT $1 OFFSET $2', [limit, offset]);
    const total = (await statements.userCount.get()).n;
    res.json(buildPaginatedResponse(users.rows.map(pub), total, page, limit));
  });

  apiRoute('post', '/users', auth, adminOnly, validate('createMember'), async (req, res) => {
    const { name, email, password, role } = req.body;
    if (await statements.userByEmail.get(email)) {
      return bad(res, 'This email is already registered');
    }
    const id = uid();
    const hash = bcrypt.hashSync(password, config.BCRYPT_ROUNDS);
    await statements.insertUser.run(id, email, name, hash, role, nowIso());
    const u = await statements.userById.get(id);

    logAudit({
      entityType: 'user',
      entityId: id,
      action: 'create',
      user: auditContext(req),
      newValues: pub(u),
    });

    triggerWebhooks('user.created', pub(u)).catch(console.error);

    res.json({ user: pub(u) });
  });

  apiRoute('patch', '/users/:id', auth, adminOnly, validate('updateUser'), async (req, res) => {
    const u = await statements.userById.get(req.params.id);
    if (!u) return res.status(404).json({ error: 'User not found' });

    const oldValues = pub(u);
    const { name, role, active, password } = req.body;
    const newName = name !== undefined ? name : u.name;
    const newRole = role !== undefined ? (role === 'admin' ? 'admin' : 'member') : u.role;
    const newActive = active !== undefined ? (active ? 1 : 0) : u.active;

    // Prevent last admin demotion/disable
    if (u.role === 'admin' && u.active && (newRole !== 'admin' || !newActive)) {
      const otherAdmins = await statements.activeAdminsExcept.get(u.id);
      if (otherAdmins.n === 0) {
        return bad(res, 'At least one active admin is required');
      }
    }

    let hash = u.password_hash;
    if (password) {
      if (password.length < 6) return bad(res, 'Password must be at least 6 characters');
      hash = bcrypt.hashSync(password, config.BCRYPT_ROUNDS);
    }

    await statements.updateUser.run(newName, newRole, newActive, hash, u.id);
    const updated = await statements.userById.get(u.id);

    logAudit({
      entityType: 'user',
      entityId: u.id,
      action: 'update',
      user: auditContext(req),
      oldValues,
      newValues: pub(updated),
    });

    triggerWebhooks('user.updated', pub(updated)).catch(console.error);

    res.json({ user: pub(updated) });
  });

  // Admin password reset for user
  apiRoute('post', '/users/:id/reset-password', auth, adminOnly, validate('changePassword'), async (req, res) => {
    const u = await statements.userById.get(req.params.id);
    if (!u) return res.status(404).json({ error: 'User not found' });
    const result = await adminResetPassword(u.id, req.body.next, req.user);
    if (!result.success) return res.status(400).json({ error: result.error });

    logAudit({
      entityType: 'user',
      entityId: u.id,
      action: 'password_reset_admin',
      user: auditContext(req),
    });

    res.json({ ok: true });
  });

  /* ---------- Files ---------- */

  apiRoute('get', '/files', auth, userRateLimit, async (req, res) => {
    const { page, limit, offset } = paginate(req.query);
    const { q, type, state } = req.query;

    let where = 'WHERE 1=1';
    const params = [];
    let paramIndex = 1;

    if (q) {
      where += ` AND (customer_name ILIKE $${paramIndex} OR phone ILIKE $${paramIndex} OR bank_name ILIKE $${paramIndex} OR address ILIKE $${paramIndex})`;
      params.push(`%${q}%`);
      paramIndex++;
    }
    if (type && type !== 'all') {
      where += ` AND type = $${paramIndex}`;
      params.push(type);
      paramIndex++;
    }
    if (state && state !== 'all') {
      if (state === 'active') {
        where += ` AND id NOT IN (SELECT file_id FROM file_stages WHERE stage_key = 'close' AND status = 'done')`;
      } else if (state === 'done') {
        where += ` AND id IN (SELECT file_id FROM file_stages WHERE stage_key = 'close' AND status = 'done')`;
      } else if (state === 'stuck') {
        where += ` AND id IN (SELECT file_id FROM file_stages WHERE status = 'stuck')`;
      }
    }

    params.push(limit, offset);

    const filesQuery = `SELECT * FROM files ${where} ORDER BY created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
    const files = await pool.query(filesQuery, params);

    const countParams = params.slice(0, -2);
    const countQuery = `SELECT COUNT(*) as n FROM files ${where}`;
    const totalResult = await pool.query(countQuery, countParams);
    const total = parseInt(totalResult.rows[0].n);

    res.json(buildPaginatedResponse(files.rows, total, page, limit));
  });

  apiRoute('get', '/files/:id', auth, async (req, res) => {
    const file = await statements.fileById.get(req.params.id);
    if (!file) return res.status(404).json({ error: 'File not found' });

    const [stages, updates, attachments] = await Promise.all([
      statements.stagesOfFile.all(file.id),
      statements.updatesOfFile.all(file.id),
      statements.getAttachments.all(file.id),
    ]);

    res.json({ file, stages, updates, attachments });
  });

  apiRoute('post', '/files', auth, validate('createFile'), async (req, res) => {
    const c = cleanFile(req.body);
    if (c.error) return bad(res, c.error);

    const file = await insertFile(c.value, req.user);

    logAudit({
      entityType: 'file',
      entityId: file.id,
      action: 'create',
      user: auditContext(req),
      newValues: file,
    });

    triggerWebhooks('file.created', file).catch(console.error);

    res.json({ file });
  });

  apiRoute('patch', '/files/:id', auth, validate('updateFile'), async (req, res) => {
    const file = await statements.fileById.get(req.params.id);
    if (!file) return res.status(404).json({ error: 'File not found' });

    const oldValues = { ...file };
    const v = {
      id: file.id,
      customer_name: req.body.customer_name ?? file.customer_name,
      phone: req.body.phone ?? file.phone,
      address: req.body.address ?? file.address,
      kw: req.body.kw !== undefined ? req.body.kw : file.kw,
      bank_name: file.type === 'loan' && req.body.bank_name !== undefined ? req.body.bank_name : file.bank_name,
      bank_contact: file.type === 'loan' && req.body.bank_contact !== undefined ? req.body.bank_contact : file.bank_contact,
      notes: req.body.notes !== undefined ? req.body.notes : file.notes,
    };

    await statements.updateFile.run(v);
    const updated = await statements.fileById.get(file.id);

    logAudit({
      entityType: 'file',
      entityId: file.id,
      action: 'update',
      user: auditContext(req),
      oldValues,
      newValues: updated,
    });

    triggerWebhooks('file.updated', updated).catch(console.error);

    res.json({ file: updated });
  });

  apiRoute('delete', '/files/:id', auth, adminOnly, async (req, res) => {
    const file = await statements.fileById.get(req.params.id);
    if (!file) return res.status(404).json({ error: 'File not found' });

    const oldValues = { ...file };
    const r = await statements.deleteFile.run(req.params.id);
    if (!r.changes) return res.status(404).json({ error: 'File not found' });

    logAudit({
      entityType: 'file',
      entityId: req.params.id,
      action: 'delete',
      user: auditContext(req),
      oldValues,
    });

    triggerWebhooks('file.deleted', { id: req.params.id, customer_name: file.customer_name }).catch(console.error);

    res.json({ ok: true });
  });

  /* ---------- Bulk Operations ---------- */

  apiRoute('post', '/files/bulk', auth, validate('bulkFiles'), async (req, res) => {
    const results = [];
    for (const item of req.body) {
      try {
        if (item.action === 'delete') {
          if (req.user.role !== 'admin') {
            results.push({ id: item.id, success: false, error: 'Admin only' });
            continue;
          }
          const r = await statements.deleteFile.run(item.id);
          results.push({ id: item.id, success: r.changes > 0 });
        } else if (item.action === 'update') {
          const file = await statements.fileById.get(item.id);
          if (!file) {
            results.push({ id: item.id, success: false, error: 'Not found' });
            continue;
          }
          const updateData = { ...file, ...item.data };
          await statements.updateFile.run(updateData);
          results.push({ id: item.id, success: true });
        }
      } catch (e) {
        results.push({ id: item.id, success: false, error: e.message });
      }
    }
    res.json({ results });
  });

  /* ---------- Imports ---------- */

  apiRoute('post', '/files/import', auth, validate('importFiles'), async (req, res) => {
    const rows = req.body.rows;
    const skipped = [];
    let created = 0;

    await transaction(async (tx) => {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const c = cleanFile(r);
        if (c.error) {
          skipped.push({ row: i + 2, reason: c.error });
          continue;
        }
        await insertFile(c.value, req.user);
        created++;
      }
    });

    logAudit({
      entityType: 'file',
      entityId: 'bulk_import',
      action: 'import',
      user: auditContext(req),
      newValues: { created, skipped: skipped.length },
    });

    triggerWebhooks('import.completed', { created, skipped: skipped.length }).catch(console.error);

    res.json({ created, skipped });
  });

  /* ---------- Stages & Updates ---------- */

  apiRoute('post', '/updates', auth, validate('createUpdate'), async (req, res) => {
    const { file_id, stage_key, update_date, note, status_after, delay_by } = req.body;

    const file = await statements.fileById.get(file_id);
    if (!file) return res.status(404).json({ error: 'File not found' });

    if (!validateStageForFile(file.type, stage_key)) {
      return bad(res, 'This stage is not available for this file type');
    }

    const stage = await statements.stageOf.get(file_id, stage_key);
    if (!stage) return bad(res, 'Stage not found');

    // Validate date
    const date = parseDate(update_date, config.TZ_NAME);
    if (isFutureDate(date, config.TZ_NAME)) {
      return bad(res, 'Future dates are not allowed');
    }

    const now = nowIso();

    await transaction(async (tx) => {
      // Insert update log
      await tx.run(
        `INSERT INTO daily_updates (id, file_id, stage_key, update_date, note, status_after, delay_by, user_id, user_name, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [uid(), file_id, stage_key, date, note, status_after, delay_by || null, req.user.id, req.user.name, now]
      );

      // Update stage status
      const newStatusSince = status_after !== stage.status ? now : stage.status_since;
      await tx.run(
        `UPDATE file_stages SET status = $1, delay_by = $2, status_since = $3, updated_at = $4, updated_by = $5 WHERE id = $6`,
        [status_after, delay_by || null, newStatusSince, now, req.user.name, stage.id]
      );
    });

    logAudit({
      entityType: 'update',
      entityId: file_id,
      action: 'create',
      user: auditContext(req),
      newValues: { file_id, stage_key, update_date: date, note, status_after, delay_by },
    });

    // Trigger webhook for stage change
    if (status_after !== stage.status) {
      triggerWebhooks('stage.changed', {
        file_id,
        stage_key,
        old_status: stage.status,
        new_status: status_after,
        delay_by,
        updated_by: req.user.name,
      }).catch(console.error);

      if (status_after === 'stuck') {
        triggerWebhooks('stage.stuck', {
          file_id,
          stage_key,
          delay_by,
          customer_name: file.customer_name,
        }).catch(console.error);
      }
    }

    triggerWebhooks('update.created', {
      file_id,
      stage_key,
      update_date: date,
      note,
      status_after,
      delay_by,
      user_name: req.user.name,
    }).catch(console.error);

    res.json({ ok: true });
  });

  /* ---------- Attachments ---------- */

  apiRoute('post', '/files/:id/attachments', auth, upload.single('file'), async (req, res) => {
    const file = await statements.fileById.get(req.params.id);
    if (!file) return res.status(404).json({ error: 'File not found' });
    if (!req.file) return bad(res, 'No file uploaded');

    const id = uid();
    const storedName = `${id}-${req.file.originalname}`;
    const storedPath = path.join(config.UPLOAD_DIR, storedName);

    // Move file to permanent location
    fs.renameSync(req.file.path, storedPath);

    await statements.insertAttachment.run(
      id,
      file.id,
      req.file.originalname,
      storedName,
      req.file.mimetype,
      req.file.size,
      req.user.name,
      nowIso()
    );

    logAudit({
      entityType: 'attachment',
      entityId: id,
      action: 'create',
      user: auditContext(req),
      newValues: { file_id: file.id, original_name: req.file.originalname, mime_type: req.file.mimetype },
    });

    res.json({ attachment: { id, original_name: req.file.originalname, mime_type: req.file.mimetype, size_bytes: req.file.size } });
  });

  apiRoute('get', '/files/:id/attachments', auth, async (req, res) => {
    const file = await statements.fileById.get(req.params.id);
    if (!file) return res.status(404).json({ error: 'File not found' });
    const attachments = await statements.getAttachments.all(file.id);
    res.json({ attachments });
  });

  apiRoute('get', '/attachments/:id/download', auth, async (req, res) => {
    const attachment = await pool.query('SELECT * FROM file_attachments WHERE id = $1', [req.params.id]);
    if (!attachment.rows[0]) return res.status(404).json({ error: 'Attachment not found' });

    const filePath = path.join(config.UPLOAD_DIR, attachment.rows[0].stored_name);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found on disk' });

    res.download(filePath, attachment.rows[0].original_name);
  });

  apiRoute('delete', '/attachments/:id', auth, adminOnly, async (req, res) => {
    const attachment = await pool.query('SELECT * FROM file_attachments WHERE id = $1', [req.params.id]);
    if (!attachment.rows[0]) return res.status(404).json({ error: 'Attachment not found' });

    const filePath = path.join(config.UPLOAD_DIR, attachment.rows[0].stored_name);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

    await statements.deleteAttachment.run(req.params.id);

    logAudit({
      entityType: 'attachment',
      entityId: req.params.id,
      action: 'delete',
      user: auditContext(req),
    });

    res.json({ ok: true });
  });

  /* ---------- Webhooks (Admin) ---------- */

  apiRoute('get', '/webhooks', auth, adminOnly, async (req, res) => {
    const webhooks = await listWebhooks();
    res.json({ webhooks });
  });

  apiRoute('post', '/webhooks', auth, adminOnly, validate('createWebhook'), async (req, res) => {
    const { url, events } = req.body;
    const webhook = await createWebhook({ url, events, createdBy: req.user.name });
    res.json({ webhook: await getWebhook(webhook.id) });
  });

  apiRoute('get', '/webhooks/:id', auth, adminOnly, async (req, res) => {
    const webhook = await getWebhook(req.params.id);
    if (!webhook) return res.status(404).json({ error: 'Webhook not found' });
    res.json({ webhook });
  });

  apiRoute('get', '/webhooks/:id/deliveries', auth, adminOnly, async (req, res) => {
    const deliveries = await getDeliveryHistory(req.params.id);
    res.json({ deliveries });
  });

  apiRoute('patch', '/webhooks/:id', auth, adminOnly, validate('updateWebhook'), async (req, res) => {
    const webhook = await updateWebhook(req.params.id, req.body);
    if (!webhook) return res.status(404).json({ error: 'Webhook not found' });
    res.json({ webhook });
  });

  apiRoute('delete', '/webhooks/:id', auth, adminOnly, async (req, res) => {
    const deleted = await deleteWebhook(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Webhook not found' });
    res.json({ ok: true });
  });

  /* ---------- Saved Filters ---------- */

  apiRoute('get', '/filters', auth, async (req, res) => {
    const filters = await statements.getFilters.all(req.user.id);
    res.json({ filters: filters.map(f => ({ ...f, filters: JSON.parse(f.filters) })) });
  });

  apiRoute('post', '/filters', auth, validate('saveFilter'), async (req, res) => {
    const { name, filters, is_default } = req.body;
    if (is_default) {
      await statements.updateFilterDefault.run(req.user.id);
    }
    const id = uid();
    await statements.insertFilter.run(id, req.user.id, name, JSON.stringify(filters), is_default ? 1 : 0, nowIso());
    res.json({ filter: { id, name, filters, is_default: !!is_default } });
  });

  apiRoute('delete', '/filters/:id', auth, async (req, res) => {
    const r = await statements.deleteFilter.run(req.params.id, req.user.id);
    if (!r.changes) return res.status(404).json({ error: 'Filter not found' });
    res.json({ ok: true });
  });

  /* ---------- User Preferences ---------- */

  apiRoute('get', '/preferences', auth, async (req, res) => {
    const prefs = await statements.getPreferences.get(req.user.id);
    res.json({ preferences: prefs || { theme: 'system', language: 'hi', timezone: config.TZ_NAME, density: 'comfortable', notifications_enabled: 1 } });
  });

  apiRoute('put', '/preferences', auth, validate('updatePreferences'), async (req, res) => {
    const { theme, language, timezone, density, notifications_enabled } = req.body;
    await statements.upsertPreferences.run(
      req.user.id,
      theme || 'system',
      language || 'hi',
      timezone || config.TZ_NAME,
      density || 'comfortable',
      notifications_enabled !== undefined ? (notifications_enabled ? 1 : 0) : 1,
      nowIso()
    );
    res.json({ ok: true });
  });

  /* ---------- Audit Log ---------- */

  apiRoute('get', '/audit/:entityType/:entityId', auth, adminOnly, async (req, res) => {
    const { entityType, entityId } = req.params;
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const history = await statements.getAuditHistory.all(entityType, entityId, limit);
    res.json({ history });
  });

  /* ---------- Data Export ---------- */

  apiRoute('get', '/data', auth, async (req, res) => {
    const [files, stages, updates] = await Promise.all([
      statements.allFiles.all(),
      statements.allStages.all(),
      statements.allUpdates.all(),
    ]);
    res.json({ files, stages, updates });
  });

  /* ---------- Error Handling ---------- */

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  v1Router.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // Global error handler
  app.use((err, req, res, next) => {
    logger.error({ err, path: req.path, method: req.method }, 'Request error');

    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }

    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body too large' });
    }

    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `File size exceeds ${config.MAX_FILE_SIZE_MB}MB limit` });
    }

    const message = config.NODE_ENV === 'production'
      ? 'Server me gadbad hui'
      : err.message;

    res.status(err.status || 500).json({ error: message });
  });

  return app;
}

/* ---------- Startup ---------- */

async function start() {
  // Initialize database tables
  await init();

  if (require.main === module) {
    const PORT = config.PORT;
    const HOST = config.HOST;

    const server = createApp().listen(PORT, HOST, () => {
      logger.info(`🚀 Solar File Tracker API running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
      logger.info(`   Environment: ${config.NODE_ENV}`);
    });

    // Graceful shutdown
    const shutdown = async (signal) => {
      logger.info(`${signal} received, shutting down gracefully...`);
      server.close(async () => {
        await shutdownRateLimit();
        await pool.end();
        logger.info('Server closed');
        process.exit(0);
      });

      setTimeout(() => {
        logger.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  }
}

start().catch(err => {
  console.error('Failed to start:', err);
  process.exit(1);
});

module.exports = { createApp, pool };