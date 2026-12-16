/* Review L-1 of wave S1: a signed-in route that names its action in the body read the whole body before the sign-in
   check (4 MB for /api/batch-checks, 640 KiB of a chunked body for /api/lists/named). ownerActionRoute
   (src/lib/api/owner-route.ts) refuses a declared Content-Length over the cap and reads no byte before the session passes
   the owner level; then it reads at most the cap. The real routes, ownerActionRoute, requestOwner and the route list run;
   only Supabase Auth is a fixture, and the database must not be reached. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
function compile(file, resolve) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(resolve, fixture, fixture.exports);
  return fixture.exports;
}

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const MAIN = '00000000-0000-4000-8000-0000000000f1', BACKUP = '00000000-0000-4000-8000-0000000000f2';
const now = () => Math.floor(Date.now() / 1000);
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = claims => `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64({ sub: OWNER, role: 'authenticated', ...claims })}.c2lnbmF0dXJl`;
/** A session whose last app code was `secondsAgo` seconds ago: the owner level lasts 12 hours, the fresh one 15 minutes. */
const withCode = secondsAgo => jwt({ aal: 'aal2', amr: [{ method: 'totp', timestamp: now() - secondsAgo }, { method: 'password', timestamp: now() - 86_400 }] });
const factor = id => ({ id, status: 'verified', factor_type: 'totp', friendly_name: id.slice(-2) });
const owner = { id: OWNER, app_metadata: { provider: 'email', role: 'owner', factors: [MAIN, BACKUP] }, factors: [factor(MAIN), factor(BACKUP)] };

/** The site with Supabase Auth as a fixture: tokens made by `withCode` are valid, anything else is refused. */
function site() {
  Object.assign(process.env, { SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'fixture-secret', SUPABASE_PUBLISHABLE_KEY: 'fixture-public' });
  const asked = [];
  const refuse = () => { throw new Error('the database must not be reached'); };
  const supabase = { createClient: () => ({
    auth: { getUser: async token => {
      asked.push(token);
      return token.endsWith('.c2lnbmF0dXJl') ? { data: { user: owner }, error: null } : { data: { user: null }, error: { status: 403 } };
    } },
    from: refuse, rpc: refuse,
  }) };
  const stubs = {
    'server-only': {},
    '@supabase/supabase-js': supabase,
    '@/lib/risk/engine': { buildReport: refuse },
    '@/lib/lists/server': { withPersonalMatches: refuse },
    '@/lib/storage/check-snapshots': { storeCheckSnapshot: refuse, readCheckSnapshot: refuse },
  };
  const modules = new Map();
  const source = file => {
    const found = [file, file + '.ts', file + '.tsx', path.join(file, 'index.ts')].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!found) throw new Error('No source for ' + file);
    if (!modules.has(found)) {
      const exports = {};
      modules.set(found, exports);
      Object.assign(exports, compile(found, name => Object.hasOwn(stubs, name) ? stubs[name]
        : name.startsWith('@/') ? source(path.join(root, 'src', name.slice(2)))
          : name.startsWith('.') ? source(path.resolve(path.dirname(found), name)) : require(name)));
    }
    return modules.get(found);
  };
  const route = file => source(path.join(root, 'src/app/api', file, 'route.ts'));
  return {
    asked, ownerRoute: source(path.join(root, 'src/lib/api/owner-route.ts')),
    // The three handlers that name their action in the body, with the cap of each.
    gated: [['/api/batch-checks', route('batch-checks'), 400_000], ['/api/lists/named', route('lists/named'), 600_000], ['/api/lists', route('lists'), 600_000]],
    check: route('check'),
  };
}

const CHUNK = 64 * 1024;
/**
 * A 4 MiB body, 64 KiB a read, well over every cap; `pulled` counts what the server took. Nothing is read unless the
 * server asks, and each read waits a turn of the event loop, as a slow client does.
 */
function endless() {
  const body = { pulled: 0 };
  const chunk = new Uint8Array(CHUNK).fill(0x20);
  body.stream = new ReadableStream({ async pull(controller) {
    await new Promise(resolve => setImmediate(resolve));
    if (body.pulled >= 64 * CHUNK) return controller.close();
    body.pulled += CHUNK;
    controller.enqueue(chunk);
  } }, { highWaterMark: 0 });
  return body;
}
/** A server that waits for a body without a cap answers late: the timeout turns that into a failure. */
const LIMIT = { timeout: 10_000 };
const post = (url, body, headers = {}) => new Request('https://wallet.example' + url, { method: 'POST', headers, body: body.stream ?? body, duplex: 'half' });

test('an anonymous oversized request with Content-Length is refused before any byte of its body is read', LIMIT, async () => {
  const { gated, asked } = site();
  for (const [url, route, cap] of gated) {
    for (const headers of [{ 'content-length': String(cap + 1) }, { 'content-length': '5000000', authorization: 'Bearer forged.token.value' }]) {
      const body = endless();
      const reply = await route.POST(post(url, body, headers));
      assert.equal(reply.status, 413, url);
      assert.deepEqual(await reply.json(), { error: 'too_large' });
      assert.equal(body.pulled, 0, `${url} read ${body.pulled} bytes`);
    }
  }
  // The size is refused first: Supabase Auth was not even asked.
  assert.deepEqual(asked, []);
});

test('an anonymous chunked request without Content-Length is refused before any byte of its body is read', LIMIT, async () => {
  const { gated, asked } = site();
  for (const [url, route] of gated) {
    for (const headers of [{}, { authorization: 'Bearer forged.token.value' }]) {
      const body = endless();
      const reply = await route.POST(post(url, body, headers));
      assert.equal(reply.status, 401, url);
      assert.deepEqual(await reply.json(), { error: 'sign_in' });
      assert.equal(body.pulled, 0, `${url} read ${body.pulled} bytes`);
    }
  }
  // Only the forged token was shown to Supabase Auth, once per route; no body was read for it.
  assert.deepEqual(asked, Array(3).fill('forged.token.value'));
});

test('a signed-in request reads at most its cap, with or without Content-Length, and the handler does not run', LIMIT, async () => {
  const { gated } = site();
  const token = withCode(60);
  for (const [url, route, cap] of gated) {
    // No Content-Length, and a Content-Length that understates the body: the read stops at the cap either way.
    for (const headers of [{}, { 'content-length': '10' }]) {
      const body = endless();
      const reply = await route.POST(post(url, body, { authorization: `Bearer ${token}`, ...headers }));
      assert.equal(reply.status, 413, url);
      assert.ok(body.pulled > cap && body.pulled <= cap + CHUNK, `${url} read ${body.pulled} bytes for a cap of ${cap}`);
    }
  }
});

test('after sign-in the action decides the level; a body without a known action gets the strictest level of its method', LIMIT, async () => {
  const { ownerRoute } = site();
  const ran = [];
  const call = async (token, text) => {
    const reply = await ownerRoute.ownerActionRoute(post('/api/lists/named', text, { authorization: `Bearer ${token}` }), '/api/lists/named', 1_000,
      body => {
        const input = ownerRoute.parseJsonText(body);
        return ['summary', 'import'].includes(input?.action) ? input : Response.json({ error: 'invalid_input' }, { status: 400 });
      },
      async (id, input) => { ran.push([id, input.action]); return Response.json({ ok: true }); });
    return [reply.status, (await reply.json()).error];
  };
  const ownerLevel = withCode(20 * 60), fresh = withCode(60);
  assert.deepEqual(await call(ownerLevel, '{"action":"summary"}'), [200, undefined]);
  assert.deepEqual(await call(ownerLevel, '{"action":"import"}'), [401, 'fresh_second_factor']);
  // An unknown action, a body that is not JSON and one over the cap all get the level of the import.
  assert.deepEqual(await call(ownerLevel, '{"action":"other"}'), [401, 'fresh_second_factor']);
  assert.deepEqual(await call(ownerLevel, 'not json'), [401, 'fresh_second_factor']);
  assert.deepEqual(await call(ownerLevel, JSON.stringify({ action: 'summary', pad: 'x'.repeat(2_000) })), [401, 'fresh_second_factor']);
  assert.deepEqual(await call(fresh, '{"action":"import"}'), [200, undefined]);
  assert.deepEqual(await call(fresh, '{"action":"other"}'), [400, 'invalid_input']);
  assert.deepEqual(await call(fresh, JSON.stringify({ action: 'summary', pad: 'x'.repeat(2_000) })), [413, 'too_large']);
  assert.deepEqual(ran, [[OWNER, 'summary'], [OWNER, 'import']]);
});

test('public routes read at most their own cap of a body as well', LIMIT, async () => {
  const { check } = site();
  const body = endless();
  const reply = await check.POST(post('/api/check', body, { 'sec-fetch-site': 'same-origin' }));
  assert.equal(reply.status, 400);
  // /api/check takes 1,000 characters, at most 4,000 bytes.
  assert.ok(body.pulled > 4_000 && body.pulled <= 4_000 + CHUNK, `read ${body.pulled} bytes`);
});
