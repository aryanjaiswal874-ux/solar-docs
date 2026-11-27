/**
 * Request validation middleware using Zod schemas
 * Provides consistent validation for all API endpoints
 */

const { z } = require('zod');
const { bad } = require('./utils');

// Common schemas
const uuidSchema = z.string().uuid({ message: 'Invalid ID format' });
const emailSchema = z.string().email({ message: 'Invalid email format' }).toLowerCase();
const nameSchema = z.string().min(1, 'Name is required').max(100).trim();
const passwordSchema = z.string().min(6, 'Password must be at least 6 characters').max(100);
// Phone validation - Indian phone numbers (10 digits, optional +91 prefix)
const phoneSchema = z.string().max(40).trim().optional().nullable().refine(
  (val) => {
    if (!val || val === '') return true; // Allow empty
    const cleaned = val.replace(/[\-\s]/g, '');
    return /^(\+91)?[6-9]\d{9}$/.test(cleaned);
  },
  'Invalid phone number format'
);
const addressSchema = z.string().max(300).trim().optional().nullable();
const notesSchema = z.string().max(2000).trim().optional().nullable();
const kwSchema = z.coerce.number().positive('kW must be positive').max(1000, 'kW too large').optional().nullable();
const bankNameSchema = z.string().max(150).trim().optional().nullable();
const bankContactSchema = z.string().max(150).trim().optional().nullable();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

// File type
const fileTypeSchema = z.enum(['loan', 'cash']);

// Stage status
const stageStatusSchema = z.enum(['pending', 'in_progress', 'done', 'stuck']);

// Delay reasons (from stages.js)
const delayReasonSchema = z.enum([
  'Our Side',
  'Bank',
  'CSPDCL',
  'Customer',
  'Portal / Government',
]);

// User role
const roleSchema = z.enum(['admin', 'member']);

// Pagination
const paginationSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(200).default(50),
});

// File filters
const fileFiltersSchema = z.object({
  q: z.string().trim().optional(),
  type: z.enum(['all', 'loan', 'cash']).default('all'),
  state: z.enum(['active', 'stuck', 'done', 'all']).default('active'),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(200).default(50),
});

// Request body schemas
const schemas = {
  // Auth
  setup: z.object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
  }),

  login: z.object({
    email: emailSchema,
    password: z.string().min(1, 'Password is required'),
  }),

  changePassword: z.object({
    current: z.string().min(1, 'Current password is required'),
    next: passwordSchema,
  }),

  // Users (admin)
  createUser: z.object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
    role: roleSchema.default('member'),
  }),

  updateUser: z.object({
    name: nameSchema.optional(),
    role: roleSchema.optional(),
    active: z.boolean().optional(),
    password: passwordSchema.optional(),
  }).refine(data => Object.keys(data).length > 0, 'At least one field required'),

  // Files
  createFile: z.object({
    customer_name: nameSchema.max(200, 'Name too long'),
    phone: phoneSchema,
    address: addressSchema,
    kw: kwSchema,
    type: fileTypeSchema,
    bank_name: bankNameSchema,
    bank_contact: bankContactSchema,
    notes: notesSchema,
  }).refine(data => {
    if (data.type === 'loan' && (!data.bank_name || !data.bank_name.trim())) {
      return false;
    }
    return true;
  }, { message: 'Bank name required for loan type', path: ['bank_name'] }),

  updateFile: z.object({
    customer_name: nameSchema.max(200).optional(),
    phone: phoneSchema,
    address: addressSchema,
    kw: kwSchema,
    bank_name: bankNameSchema,
    bank_contact: bankContactSchema,
    notes: notesSchema,
  }).refine(data => Object.keys(data).length > 0, 'At least one field required'),

  importFiles: z.object({
    rows: z.array(z.object({
      customer_name: z.string().max(200).trim().optional(),
      phone: z.string().max(40).trim().optional().nullable(),
      address: z.string().max(300).trim().optional().nullable(),
      kw: z.union([z.string(), z.number()]).optional().nullable(),
      type: z.string().trim().optional(),
      bank_name: z.string().max(150).trim().optional().nullable(),
      bank_contact: z.string().max(150).trim().optional().nullable(),
      notes: z.string().max(2000).trim().optional().nullable(),
    })).min(1, 'At least one row required').max(2000, 'Max 2000 rows per import'),
  }),

  // Updates
  createUpdate: z.object({
    file_id: uuidSchema,
    stage_key: z.string().min(1, 'Stage is required'),
    update_date: dateSchema,
    note: z.string().min(1, 'Note is required').max(2000),
    status_after: stageStatusSchema,
    delay_by: delayReasonSchema.optional().nullable(),
  }).refine(data => {
    if (data.status_after === 'stuck' && !data.delay_by) {
      return false;
    }
    return true;
  }, { message: 'Delay reason required when status is stuck', path: ['delay_by'] }),

  // Team
  createMember: z.object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
    role: roleSchema.default('member'),
  }),

  updateMember: z.object({
    name: nameSchema.optional(),
    role: roleSchema.optional(),
    active: z.boolean().optional(),
    password: passwordSchema.optional(),
  }).refine(data => Object.keys(data).length > 0, 'At least one field required'),

  // Preferences
  updatePreferences: z.object({
    theme: z.enum(['light', 'dark', 'system']).optional(),
    language: z.enum(['hi', 'en']).optional(),
    timezone: z.string().optional(),
    density: z.enum(['compact', 'comfortable', 'spacious']).optional(),
    notifications_enabled: z.boolean().optional(),
  }),

  // Webhooks
  createWebhook: z.object({
    url: z.string().url('Valid URL required'),
    events: z.array(z.string()).min(1, 'At least one event required'),
  }),

  updateWebhook: z.object({
    url: z.string().url().optional(),
    events: z.array(z.string()).min(1).optional(),
    active: z.boolean().optional(),
  }),

  // Saved Filters
  saveFilter: z.object({
    name: z.string().min(1).max(50),
    filters: z.record(z.unknown()),
    is_default: z.boolean().optional(),
  }),

  // Password Reset
  requestPasswordReset: z.object({
    email: emailSchema,
  }),

  confirmPasswordReset: z.object({
    token: z.string().min(1, 'Token is required'),
    password: passwordSchema,
  }),

  // Bulk Operations
  bulkFiles: z.array(z.object({
    id: z.string().uuid(),
    action: z.enum(['delete', 'update']),
    data: z.record(z.unknown()).optional(),
  })).min(1).max(100),
};

/**
 * Validation middleware factory
 * @param {string} schemaName - Name of schema from schemas object
 * @param {'body'|'query'|'params'} source - Request property to validate
 */
function validate(schemaName, source = 'body') {
  const schema = schemas[schemaName];
  if (!schema) {
    throw new Error(`Validation schema '${schemaName}' not found`);
  }

  return (req, res, next) => {
    const data = req[source];
    const result = schema.safeParse(data);

    if (!result.success) {
      const errors = result.error.issues.map(issue => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      return res.status(400).json({
        error: 'Validation failed',
        details: errors,
      });
    }

    // Replace with validated/coerced data
    req[source] = result.data;
    next();
  };
}

/**
 * Validate file type matches allowed stages
 */
function validateStageForFile(fileType, stageKey) {
  const { FLOW } = require('./stages');
  return FLOW[fileType]?.includes(stageKey) ?? false;
}

/**
 * Sanitize input to prevent XSS
 */
function sanitizeInput(obj) {
  if (typeof obj === 'string') {
    return obj
      .replace(/[<>]/g, '')
      .replace(/javascript:/gi, '')
      .replace(/on\w+=/gi, '');
  }
  if (Array.isArray(obj)) {
    return obj.map(sanitizeInput);
  }
  if (obj && typeof obj === 'object') {
    const sanitized = {};
    for (const [key, value] of Object.entries(obj)) {
      sanitized[key] = sanitizeInput(value);
    }
    return sanitized;
  }
  return obj;
}

module.exports = {
  schemas,
  validate,
  validateStageForFile,
  sanitizeInput,
};