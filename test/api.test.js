// Chalane ke liye: npm test
// Requires DATABASE_URL environment variable pointing to a PostgreSQL test database
// Example: DATABASE_URL=postgresql://user:pass@localhost:5432/solar_test npm test

const os = require('os');
const path = require('path');
const fs = require('fs');
const { setGlobalDispatcher, Agent } = require('undici');

// Check for test database
const testDbUrl = process.env.DATABASE_URL || process.env.TEST_DATABASE_URL;
if (!testDbUrl) {
  console.log('⚠️  Skipping tests: No DATABASE_URL or TEST_DATABASE_URL set');
  console.log('   Set TEST_DATABASE_URL to run tests against a PostgreSQL database');
  console.log('   Example: TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/solar_test npm test');
  process.exit(0);
}

// Use test database
process.env.DATABASE_URL = testDbUrl;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-key-for-testing-only-min-32-chars';
process.env.CSRF_SECRET = 'test-csrf-secret-for-testing-only-min-32-chars';
process.env.CORS_ORIGIN = '*';
process.env.LOG_LEVEL = 'silent';

const { createApp } = require('../src/server');

// Create agent WITHOUT cookie handling - we'll use Authorization headers only
const agent = new Agent({ cookies: false });
setGlobalDispatcher(agent);

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL:', m); } else console.log('ok  :', m); };

(async () => {
  const server = createApp().listen(0);
  const base = 'http://127.0.0.1:' + server.address().port;
  let csrfToken = null;
  const call = async (method, url, body, tok, options = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (tok) headers.Authorization = 'Bearer ' + tok;
    // Don't send CSRF token for login/setup endpoints (they skip CSRF validation)
    const skipCsrf = ['/api/auth/setup', '/api/auth/login', '/api/auth/logout', '/api/auth/password'];
    const isSkipPath = skipCsrf.some(p => url.startsWith(p));
    if (csrfToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase()) && !isSkipPath) {
      headers['x-csrf-token'] = csrfToken;
    }
    const r = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined, dispatcher: agent });
    // Capture CSRF token from response (for subsequent state-changing requests)
    const newCsrf = r.headers.get('x-csrf-token');
    if (newCsrf) csrfToken = newCsrf;
    let data = null; try { data = await r.json(); } catch (e) {}
    return { s: r.status, d: data };
  };

  // setup & auth
  ok((await call('GET', '/api/auth/status')).d.needsSetup === true, 'fresh DB needs setup');
  ok((await call('GET', '/api/data')).s === 401, 'data needs login');
  ok((await call('POST', '/api/auth/setup', { name: 'Waris', email: 'bad', password: 'secret1' })).s === 400, 'setup rejects bad email');
  const setup = await call('POST', '/api/auth/setup', { name: 'Waris', email: 'Admin@Test.com', password: 'secret1' });
  ok(setup.s === 200 && setup.d.user.role === 'admin', 'setup creates admin');
  const A = setup.d.token;
  ok((await call('POST', '/api/auth/setup', { name: 'X', email: 'x@y.com', password: 'secret1' })).s === 403, 'setup only once');
  ok((await call('GET', '/api/auth/status')).d.needsSetup === false, 'status after setup');
  ok((await call('POST', '/api/auth/login', { email: 'adminwrong@test.com', password: 'wrong' })).s === 401, 'wrong password rejected');
  ok((await call('POST', '/api/auth/login', { email: 'admin@test.com', password: 'secret1' })).s === 200, 'login works (email case-insensitive)');

  // config
  const cfg = (await call('GET', '/api/config')).d;
  ok(cfg.FLOW.loan.length === 11 && cfg.FLOW.cash.length === 7, 'config returns flows');

  // team
  const mk = await call('POST', '/api/users', { name: 'Rohit', email: 'rohit@test.com', password: 'rohit123', role: 'member' }, A);
  ok(mk.s === 200 && mk.d.user.role === 'member', 'admin adds member');
  ok((await call('POST', '/api/users', { name: 'Dup', email: 'rohit@test.com', password: 'rohit123' }, A)).s === 400, 'duplicate email rejected');
  const memberLogin = await call('POST', '/api/auth/login', { email: 'rohit@test.com', password: 'rohit123' });
  console.error('DEBUG Member login result:', JSON.stringify({ status: memberLogin.s, data: memberLogin.d }));
  ok(memberLogin.s === 200, 'member login works');
  const M = memberLogin.d?.token;
  ok((await call('GET', '/api/users', null, M)).s === 403, 'member cannot list users');
  ok((await call('POST', '/api/users', { name: 'Z', email: 'z@z.com', password: 'zzzzzz' }, M)).s === 403, 'member cannot add users');

  // files
  ok((await call('POST', '/api/files', { customer_name: 'No type' }, M)).s === 400, 'file needs type');
  const loan = (await call('POST', '/api/files', { customer_name: 'Ramesh Sharma', phone: '9876543210', kw: '3', type: 'loan', bank_name: 'SBI', bank_contact: 'Verma' }, M)).d.file;
  const cash = (await call('POST', '/api/files', { customer_name: 'Sunita', type: 'cash', kw: 3, bank_name: 'ignored' }, M)).d.file;
  ok(loan.created_by === 'Rohit' && cash.bank_name === '', 'created_by set; cash ignores bank');
  let data = (await call('GET', '/api/data', null, M)).d;
  ok(data.files.length === 2 && data.stages.length === 18, 'stages auto-created (11 + 7)');

  // updates
  const up = (b) => call('POST', '/api/updates', { file_id: loan.id, update_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), ...b }, M);
  ok((await up({ stage_key: 'docs', status_after: 'done', note: 'Docs verify' })).s === 200, 'update saved');
  ok((await up({ stage_key: 'portal', status_after: 'stuck', note: 'Portal down' })).s === 400, 'stuck needs delay reason');
  ok((await up({ stage_key: 'portal', status_after: 'stuck', delay_by: 'Portal / Government', note: 'Portal down' })).s === 200, 'stuck with delay saved');
  ok((await up({ stage_key: 'portal', status_after: 'done', note: '' })).s === 400, 'note required');
  ok((await up({ stage_key: 'subsidy', status_after: 'done', note: 'x' })).s === 200, 'loan has subsidy stage');
  ok((await call('POST', '/api/updates', { file_id: cash.id, stage_key: 'subsidy', status_after: 'done', note: 'x' }, M)).s === 400, 'cash file has no subsidy stage');
  ok((await up({ stage_key: 'docs', status_after: 'done', note: 'x', update_date: '2999-01-01' })).s === 400, 'future date rejected');
  ok((await up({ stage_key: 'docs', status_after: 'weird', note: 'x' })).s === 400, 'invalid status rejected');
  data = (await call('GET', '/api/data', null, M)).d;
  const st = k => data.stages.find(s => s.file_id === loan.id && s.stage_key === k);
  ok(st('docs').status === 'done' && st('portal').status === 'stuck' && st('portal').delay_by === 'Portal / Government', 'stage status reflects updates');
  ok(st('portal').updated_by === 'Rohit' && data.updates.length === 3, 'updated_by from login, log has 3 entries');

  // edit & permissions
  const patchResult = await call('PATCH', '/api/files/' + loan.id, { phone: '9876543210' }, M);
  ok(patchResult.d?.file?.type === 'loan', 'type cannot be changed');
  ok((await call('DELETE', '/api/files/' + cash.id, null, M)).s === 403, 'member cannot delete');
  ok((await call('DELETE', '/api/files/' + cash.id, null, A)).s === 200, 'admin deletes file');
  data = (await call('GET', '/api/data', null, A)).d;
  ok(data.files.length === 1 && data.stages.length === 11, 'delete cascades stages');

  // import
  const imp = await call('POST', '/api/files/import', { rows: [
    { customer_name: 'A One', type: 'Bank Loan', bank_name: 'HDFC', kw: '2', phone: '9876543210' }, { customer_name: 'B Two', type: 'cash', kw: '3', phone: '9876543211' },
    { customer_name: '', type: 'cash', phone: '9876543212' }, { customer_name: 'C', type: 'unknown', phone: '9876543213' }
  ] }, M);
  console.error('Import result:', JSON.stringify(imp.d));
  ok(imp.d.created === 2 && imp.d.skipped.length === 2, 'import creates valid, skips invalid');

  // filters
  const fsave = await call('POST', '/api/filters', { name: 'My Filter', filters: { type: 'loan', state: 'active' }, is_default: true }, M);
  ok(fsave.s === 200 && fsave.d.filter.name === 'My Filter', 'save filter');
  const flist = await call('GET', '/api/filters', null, M);
  ok(flist.d.filters.length === 1 && flist.d.filters[0].is_default, 'list filters');
  const fdel = await call('DELETE', '/api/filters/' + flist.d.filters[0].id, null, M);
  ok(fdel.s === 200, 'delete filter');

  // preferences
  const pref = await call('PUT', '/api/preferences', { theme: 'dark', language: 'en', density: 'compact' }, M);
  ok(pref.s === 200, 'update preferences');
  const prefGet = await call('GET', '/api/preferences', null, M);
  ok(prefGet.d.preferences.theme === 'dark', 'get preferences');

  // webhooks (admin)
  const wh = await call('POST', '/api/webhooks', { url: 'https://example.com/webhook', events: ['file.created', 'stage.changed'] }, A);
  ok(wh.s === 200 && wh.d.webhook.url === 'https://example.com/webhook', 'create webhook');
  const whList = await call('GET', '/api/webhooks', null, A);
  ok(whList.d.webhooks.length === 1, 'list webhooks');
  const whDel = await call('DELETE', '/api/webhooks/' + whList.d.webhooks[0].id, null, A);
  ok(whDel.s === 200, 'delete webhook');

  // audit log
  const audit = await call('GET', '/api/audit/file/' + loan.id, null, A);
  ok(audit.s === 200 && audit.d.history.length > 0, 'audit log has entries');

  // data export
  const exportData = await call('GET', '/api/data', null, A);
  ok(exportData.d.files.length === 1, 'export has files');

  // cleanup test data
  await call('DELETE', '/api/files/' + loan.id, null, A);
  await call('DELETE', '/api/users/' + mk.d.user.id, null, A);

  server.close();
  console.log(fails === 0 ? '\n✅ All tests passed!' : `\n❌ ${fails} test(s) failed`);
  process.exit(fails > 0 ? 1 : 0);
})();