/**
 * Webhook system for event notifications
 * Supports file created, stage changed, stuck alerts, etc.
 */

const crypto = require('crypto');
const { statements } = require('./statements-pg');
const { config } = require('./config');
const { uid, nowIso } = require('./utils');

/**
 * Supported webhook events
 */
const WEBHOOK_EVENTS = [
  'file.created',
  'file.updated',
  'file.deleted',
  'stage.changed',
  'stage.stuck',
  'update.created',
  'user.created',
  'user.updated',
  'import.completed',
  'backup.created',
];

/**
 * Verify webhook signature
 */
function verifyWebhookSignature(payload, signature, secret) {
  const expected = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

/**
 * Generate webhook signature
 */
function generateWebhookSignature(payload, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
}

/**
 * Trigger webhooks for an event
 * Fire-and-forget with retry logic
 */
async function triggerWebhooks(event, payload) {
  const webhooks = await statements.listWebhooks.all();

  for (const webhook of webhooks) {
    const events = JSON.parse(webhook.events);
    if (!events.includes(event)) continue;

    // Queue delivery attempt
    deliverWebhook(webhook, event, payload).catch(err => {
      console.error(`Webhook delivery failed for ${webhook.id}:`, err.message);
    });
  }
}

/**
 * Deliver webhook with retries
 */
async function deliverWebhook(webhook, event, payload, attempt = 1) {
  const maxAttempts = 3;
  const timeout = config.WEBHOOK_TIMEOUT_MS;

  const deliveryId = uid();
  const createdAt = nowIso();

  try {
    const payloadStr = JSON.stringify({
      event,
      timestamp: createdAt,
      data: payload,
    });

    const signature = generateWebhookSignature(payloadStr, webhook.secret);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    const response = await fetch(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Event': event,
        'X-Webhook-Signature': signature,
        'X-Webhook-Delivery': deliveryId,
        'User-Agent': 'Solar-File-Tracker/1.0',
      },
      body: payloadStr,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    const responseBody = await response.text().catch(() => '');

    // Record delivery
    await statements.insertDelivery.run(
      deliveryId,
      webhook.id,
      event,
      payloadStr,
      response.status,
      responseBody,
      attempt,
      createdAt,
      response.ok ? 1 : 0
    );

    if (response.ok) {
      // Reset failure count on success
      if (webhook.failure_count > 0) {
        await statements.resetFailure.run(webhook.id);
      }
      return { success: true };
    }

    // Handle retry
    if (attempt < maxAttempts) {
      // Exponential backoff: 1s, 2s, 4s
      const delay = Math.pow(2, attempt - 1) * 1000;
      await new Promise(r => setTimeout(r, delay));
      return deliverWebhook(webhook, event, payload, attempt + 1);
    }

    // Max attempts reached
    await statements.incrementFailure.run(webhook.id);

    return { success: false, error: `HTTP ${response.status}` };
  } catch (err) {
    // Record failed delivery
    await statements.insertDelivery.run(
      deliveryId,
      webhook.id,
      event,
      JSON.stringify(payload),
      0,
      err.message,
      attempt,
      createdAt,
      0
    );

    if (attempt < maxAttempts) {
      const delay = Math.pow(2, attempt - 1) * 1000;
      await new Promise(r => setTimeout(r, delay));
      return deliverWebhook(webhook, event, payload, attempt + 1);
    }

    // Max attempts reached
    await statements.incrementFailure.run(webhook.id);

    return { success: false, error: err.message };
  }
}

/**
 * Create a new webhook
 */
async function createWebhook({ url, events, createdBy }) {
  const secret = crypto.randomBytes(32).toString('hex');
  const id = uid();
  const createdAt = nowIso();

  await statements.createWebhook.run(
    id,
    url,
    secret,
    JSON.stringify(events),
    1,
    createdBy,
    createdAt
  );

  return { id, url, secret, events, active: 1, createdBy, createdAt };
}

/**
 * Get webhook by ID (without secret)
 */
async function getWebhook(id) {
  const webhook = await statements.getWebhook.get(id);
  if (!webhook) return null;
  return {
    ...webhook,
    events: JSON.parse(webhook.events),
    secret: undefined, // Never expose secret
  };
}

/**
 * List all webhooks (without secrets)
 */
async function listWebhooks() {
  const webhooks = await statements.listWebhooks.all();
  return webhooks.map(w => ({
    ...w,
    events: JSON.parse(w.events),
    secret: undefined,
  }));
}

/**
 * Update webhook
 */
async function updateWebhook(id, { url, events, active }) {
  const webhook = await statements.getWebhook.get(id);
  if (!webhook) return null;

  const newUrl = url || webhook.url;
  const newEvents = events ? JSON.stringify(events) : webhook.events;
  const newActive = active !== undefined ? (active ? 1 : 0) : webhook.active;

  await statements.updateWebhook.run(newUrl, webhook.secret, newEvents, newActive, webhook.failure_count, id);
  return getWebhook(id);
}

/**
 * Delete webhook
 */
async function deleteWebhook(id) {
  const result = await statements.deleteWebhook.run(id);
  return result.changes > 0;
}

/**
 * Get webhook delivery history
 */
async function getDeliveryHistory(webhookId, limit = 50) {
  return statements.getDeliveries.all(webhookId, limit);
}

module.exports = {
  WEBHOOK_EVENTS,
  triggerWebhooks,
  createWebhook,
  getWebhook,
  listWebhooks,
  updateWebhook,
  deleteWebhook,
  getDeliveryHistory,
  verifyWebhookSignature,
};