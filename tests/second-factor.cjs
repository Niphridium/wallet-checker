/* Sign-in with the app code (S1-3, S1-5; 00-security.md C-05 and C-36, T-01, T-03, T-31). The real ownerRoute and
   requestOwner run; only the answer of Supabase Auth is a fixture. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
function load(file, resolve) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(resolve, fixture, fixture.exports);
  return fixture.exports;
}

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const MAIN = '00000000-0000-4000-8000-0000000000f1', BACKUP = '00000000-0000-4000-8000-0000000000f2';
const THIEF = '00000000-0000-4000-8000-0000000000f9';
const now = () => Math.floor(Date.now() / 1000);
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
/** A token as Supabase Auth issues it; the fixture below plays the part of its signature check. */
const jwt = claims => `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64({ sub: OWNER, role: 'authenticated', ...claims })}.c2lnbmF0dXJl`;
const withCode = (secondsAgo, extra = {}) => jwt({ aal: 'aal2', amr: [{ method: 'totp', timestamp: now() - secondsAgo }, { method: 'password', timestamp: now() - 86_400 }], ...extra });
const factor = (id, status = 'verified') => ({ id, status, factor_type: 'totp', friendly_name: id.slice(-2) });
const ownerUser = (overrides = {}) => ({ id: OWNER, app_metadata: { provider: 'email', role: 'owner', factors: [MAIN, BACKUP] },
  factors: [factor(MAIN), factor(BACKUP)], ...overrides });

function routes(user, { revoked = false } = {}) {
  const env = { SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'fixture-secret', SUPABASE_PUBLISHABLE_KEY: 'fixture-public' };
  Object.assign(process.env, env);
  const asked = [];
  const notices = [];
  const supabase = { createClient: () => ({ auth: { getUser: async token => {
    asked.push(token);
    return revoked || !user ? { data: { user: null }, error: { status: 403, code: 'session_not_found' } } : { data: { user }, error: null };
  } }, rpc: async (name, args) => { notices.push([name, args]); return { data: null, error: null }; } }) };
  const server = load('src/lib/storage/server.ts', name => name === 'server-only' ? {} : name === '@supabase/supabase-js' ? supabase
    : name === '@/lib/auth/second-factor' ? load('src/lib/auth/second-factor.ts', require) : require(name));
  const owner = load('src/lib/api/owner-route.ts', name => name === 'server-only' ? {} : name === '@/lib/storage/server' ? server
    : name === '@/app/routes.manifest' ? load('src/app/routes.manifest.ts', require) : require(name));
  /** Runs the wrapper; the answer, and whether the handler ran. */
  const call = async (token, route, method = 'GET') => {
    let ran = false;
    const request = new Request('https://wallet.example/api/x', { method, headers: token === undefined ? {} : { authorization: `Bearer ${token}` } });
    const reply = await owner.ownerRoute(request, route, async id => { ran = id; return Response.json({ ok: true }); });
    return { status: reply.status, error: reply.status === 200 ? undefined : (await reply.json()).error, ran };
  };
  return { call, asked, notices };
}

const OWNER_ROUTE = '/api/cases';
const DOSSIER = action => ({ path: '/api/cases/[id]/dossier', action });

test('a token without the owner role is refused: sign-up through the public key gets nothing (T-01)', async () => {
  const { call } = routes(ownerUser({ app_metadata: { provider: 'email' } }));
  assert.deepEqual(await call(withCode(60), OWNER_ROUTE), { status: 401, error: 'sign_in', ran: false });
  // The role is read from the user record, not from the token: a token that claims it changes nothing.
  assert.deepEqual(await call(withCode(60, { app_metadata: { role: 'owner' }, user_role: 'owner' }), OWNER_ROUTE), { status: 401, error: 'sign_in', ran: false });
  const other = routes(ownerUser({ app_metadata: { role: 'admin', factors: [MAIN, BACKUP] } }));
  assert.equal((await other.call(withCode(60), OWNER_ROUTE)).error, 'sign_in');
});

test('no token, a malformed one, a revoked session or a token of another user: sign_in, and nothing runs', async () => {
  assert.deepEqual(await routes(ownerUser()).call(undefined, OWNER_ROUTE), { status: 401, error: 'sign_in', ran: false });
  const malformed = routes(ownerUser());
  assert.deepEqual(await malformed.call('not-a-token', OWNER_ROUTE), { status: 401, error: 'sign_in', ran: false });
  assert.deepEqual(malformed.asked, [], 'a malformed token never reaches Supabase');
  assert.deepEqual(await routes(ownerUser(), { revoked: true }).call(withCode(60), OWNER_ROUTE), { status: 401, error: 'sign_in', ran: false });
  assert.deepEqual(await routes(ownerUser()).call(withCode(60, { sub: '00000000-0000-4000-8000-0000000000b2' }), OWNER_ROUTE),
    { status: 401, error: 'sign_in', ran: false });
});

test('a stolen password is not enough: without the second factor every signed-in route answers second_factor', async () => {
  const { call } = routes(ownerUser());
  const password = jwt({ aal: 'aal1', amr: [{ method: 'password', timestamp: now() - 30 }] });
  assert.deepEqual(await call(password, OWNER_ROUTE), { status: 401, error: 'second_factor', ran: false });
  assert.deepEqual(await call(password, DOSSIER('pdf')), { status: 401, error: 'second_factor', ran: false });
  // aal2 without an app code (for example a recovery path) and an app code in a token that is still aal1 do not count.
  assert.equal((await call(jwt({ aal: 'aal2', amr: [{ method: 'password', timestamp: now() }] }), OWNER_ROUTE)).error, 'second_factor');
  assert.equal((await call(jwt({ aal: 'aal1', amr: [{ method: 'totp', timestamp: now() }] }), OWNER_ROUTE)).error, 'second_factor');
});

test('a stolen session lives at most 12 hours after the last code (T-03 a)', async () => {
  const { call } = routes(ownerUser());
  assert.deepEqual(await call(withCode(11 * 3600 + 3500), OWNER_ROUTE), { status: 200, error: undefined, ran: OWNER });
  assert.deepEqual(await call(withCode(12 * 3600 + 5), OWNER_ROUTE), { status: 401, error: 'second_factor', ran: false });
  // The newest app code counts, not the first one of the session.
  const twice = jwt({ aal: 'aal2', amr: [{ method: 'totp', timestamp: now() - 13 * 3600 }, { method: 'totp', timestamp: now() - 60 }] });
  assert.equal((await call(twice, OWNER_ROUTE)).status, 200);
});

test('only an app code counts, under either of its two names in amr: "totp" or "mfa/totp"', async () => {
  const { call } = routes(ownerUser());
  const named = (method, secondsAgo) => jwt({ aal: 'aal2', amr: [{ method, timestamp: now() - secondsAgo }, { method: 'password', timestamp: now() - 86_400 }] });
  for (const method of ['totp', 'mfa/totp']) {
    assert.deepEqual(await call(named(method, 60), OWNER_ROUTE), { status: 200, error: undefined, ran: OWNER }, method);
    assert.equal((await call(named(method, 60), DOSSIER('csv'))).status, 200, method);
    assert.equal((await call(named(method, 16 * 60), DOSSIER('csv'))).error, 'fresh_second_factor', method);
  }
  // aal2 reached in any other way is no app code, and neither is a near spelling.
  for (const method of ['mfa/phone', 'mfa/webauthn', 'mfa/recovery_code', 'password', 'otp', 'oauth', 'magiclink', 'sso/saml', 'web3',
    'anonymous', 'TOTP', 'mfa/TOTP', 'totp/mfa', 'mfa/totp/x', ' totp']) {
    assert.deepEqual(await call(named(method, 60), OWNER_ROUTE), { status: 401, error: 'second_factor', ran: false }, method);
  }
  // A list of bare names (RFC 8176) carries no time, so it holds no code either.
  assert.equal((await call(jwt({ aal: 'aal2', amr: ['totp', 'mfa/totp'] }), OWNER_ROUTE)).error, 'second_factor');
});

test('a code time ahead of the server clock, or in milliseconds, is no code (L-2)', async () => {
  const { call } = routes(ownerUser());
  const at = timestamp => jwt({ aal: 'aal2', amr: [{ method: 'totp', timestamp }] });
  assert.equal((await call(at(now() + 30), DOSSIER('csv'))).status, 200, 'clocks a few seconds apart');
  assert.deepEqual(await call(at(now() + 120), OWNER_ROUTE), { status: 401, error: 'second_factor', ran: false });
  assert.deepEqual(await call(at(now() + 86_400), DOSSIER('csv')), { status: 401, error: 'second_factor', ran: false });
  assert.deepEqual(await call(at(Date.now()), DOSSIER('csv')), { status: 401, error: 'second_factor', ran: false });
  assert.deepEqual(await call(at(Date.now() - 16 * 60_000), OWNER_ROUTE), { status: 401, error: 'second_factor', ran: false });
  // An entry that is no code does not hide one that is.
  const mixed = jwt({ aal: 'aal2', amr: [{ method: 'totp', timestamp: Date.now() }, { method: 'mfa/totp', timestamp: now() - 60 }] });
  assert.equal((await call(mixed, DOSSIER('csv'))).status, 200);
});

test('16 minutes after the code: file downloads and imports ask for a new one, the PDF does not (T-03 b, PT-05)', async () => {
  const { call } = routes(ownerUser());
  const old = withCode(16 * 60);
  for (const format of ['csv', 'json', 'xlsx']) assert.deepEqual(await call(old, DOSSIER(format)), { status: 401, error: 'fresh_second_factor', ran: false });
  assert.deepEqual(await call(old, DOSSIER('zip'), 'POST'), { status: 401, error: 'fresh_second_factor', ran: false });
  assert.deepEqual(await call(old, { path: '/api/batch-checks', action: 'csv' }), { status: 401, error: 'fresh_second_factor', ran: false });
  assert.deepEqual(await call(old, { path: '/api/batch-checks', action: 'start' }, 'POST'), { status: 401, error: 'fresh_second_factor', ran: false });
  assert.deepEqual(await call(old, { path: '/api/lists', action: 'import' }, 'POST'), { status: 401, error: 'fresh_second_factor', ran: false });
  assert.deepEqual(await call(old, { path: '/api/lists/named', action: 'import' }, 'POST'), { status: 401, error: 'fresh_second_factor', ran: false });
  // An action the list does not know, or none, gets the strictest level of its method.
  assert.equal((await call(old, { path: '/api/lists', action: 'something' }, 'POST')).error, 'fresh_second_factor');
  assert.equal((await call(old, { path: '/api/lists', action: undefined }, 'POST')).error, 'fresh_second_factor');
  for (const allowed of [[DOSSIER('pdf'), 'GET'], ['/api/saved-reports/[id]/pdf', 'GET'], [{ path: '/api/lists', action: 'preview' }, 'POST'],
    [{ path: '/api/batch-checks', action: 'step' }, 'POST'], [{ path: '/api/batch-checks', action: 'json' }, 'GET']]) {
    assert.deepEqual(await call(old, allowed[0], allowed[1]), { status: 200, error: undefined, ran: OWNER }, JSON.stringify(allowed));
  }
  const fresh = withCode(14 * 60);
  assert.equal((await call(fresh, DOSSIER('csv'))).status, 200);
  assert.equal((await call(fresh, { path: '/api/lists/named', action: 'import' }, 'POST')).status, 200);
});

test('an added or a missing factor stops every signed-in route with factor_changed (T-31, PT-31)', async () => {
  const code = withCode(60);
  const thief = routes(ownerUser({ factors: [factor(MAIN), factor(BACKUP), factor(THIEF)] }));
  assert.deepEqual(await thief.call(code, DOSSIER('zip'), 'POST'), { status: 401, error: 'factor_changed', ran: false });
  // The token does not say which factor gave the code: the thief's own factor would renew the 12 hours of T-03 a.
  assert.deepEqual(await thief.call(code, OWNER_ROUTE), { status: 401, error: 'factor_changed', ran: false });
  assert.deepEqual(await thief.call(code, DOSSIER('pdf')), { status: 401, error: 'factor_changed', ran: false });
  const removed = routes(ownerUser({ factors: [factor(THIEF)], app_metadata: { role: 'owner', factors: [MAIN, BACKUP] } }));
  assert.equal((await removed.call(code, DOSSIER('csv'))).error, 'factor_changed');
  assert.equal((await routes(ownerUser({ factors: [factor(MAIN)] })).call(code, DOSSIER('csv'))).error, 'factor_changed');
  // An unverified factor (an enrolment left halfway) is not a factor yet.
  assert.equal((await routes(ownerUser({ factors: [factor(MAIN), factor(BACKUP), factor(THIEF, 'unverified')] })).call(code, DOSSIER('csv'))).status, 200);
  // Nothing pinned, or a malformed pin, fails closed.
  for (const pinned of [undefined, [], 'f1,f2', [MAIN, BACKUP, 7], [`${MAIN},${BACKUP}`]]) {
    const user = ownerUser({ app_metadata: { role: 'owner', factors: pinned } });
    assert.equal((await routes(user).call(code, DOSSIER('csv'))).error, 'factor_changed', JSON.stringify(pinned));
    assert.equal((await routes(user).call(code, OWNER_ROUTE)).error, 'factor_changed', JSON.stringify(pinned));
  }
  // No verified factor at all, with matching empty pins, is still refused.
  assert.equal((await routes(ownerUser({ factors: [], app_metadata: { role: 'owner', factors: [] } })).call(code, OWNER_ROUTE)).error, 'factor_changed');
  // Pinned in another order: the same set.
  assert.equal((await routes(ownerUser({ app_metadata: { role: 'owner', factors: [BACKUP, MAIN] } })).call(code, DOSSIER('csv'))).status, 200);
  // An old code with changed factors: the factor change is named first, so a new code alone does not hide it.
  assert.equal((await thief.call(withCode(20 * 60), DOSSIER('csv'))).error, 'factor_changed');
  // Past 12 hours the code is asked first; the factor change follows once it is entered.
  assert.equal((await thief.call(withCode(13 * 3600), OWNER_ROUTE)).error, 'second_factor');
  // Wave C2: each factor_changed refusal asks for the notice in «Входящие» (SQL keeps one a day and writes its journal
  // row); other refusals and allowed requests ask for none.
  assert.equal(thief.notices.length, 4);
  assert.ok(thief.notices.every(([name, args]) => name === 'core_notice' && args.p_owner === OWNER && args.p_what === 'factor_changed'));
  const calm = routes(ownerUser());
  await calm.call(code, OWNER_ROUTE);
  await calm.call(withCode(13 * 3600), OWNER_ROUTE);
  await calm.call(jwt({ aal: 'aal1', amr: [{ method: 'password', timestamp: now() - 30 }] }), OWNER_ROUTE);
  assert.deepEqual(calm.notices, []);
});

test('the browser asks for the code exactly when the server would refuse', () => {
  const { sessionStep, SESSION_CODE_SECONDS } = load('src/lib/auth/second-factor.ts', require);
  const t = now();
  const level = (currentLevel, nextLevel, amr = []) => ({ currentLevel, nextLevel, currentAuthenticationMethods: amr });
  assert.equal(sessionStep(level('aal1', 'aal1', [{ method: 'password', timestamp: t }]), t), 'enrol');
  assert.equal(sessionStep(level('aal1', 'aal2', [{ method: 'password', timestamp: t }]), t), 'code');
  assert.equal(sessionStep(level('aal2', 'aal2', [{ method: 'totp', timestamp: t - 60 }]), t), 'page');
  assert.equal(sessionStep(level('aal2', 'aal2', [{ method: 'totp', timestamp: t - SESSION_CODE_SECONDS - 1 }]), t), 'code');
  assert.equal(sessionStep(level('aal2', 'aal2', [{ method: 'mfa/totp', timestamp: t - 60 }]), t), 'page');
  assert.equal(sessionStep(level('aal2', 'aal2', [{ method: 'mfa/phone', timestamp: t - 60 }]), t), 'code');
  assert.equal(sessionStep(level('aal2', 'aal2', [{ method: 'totp', timestamp: t + 3600 }]), t), 'code');
  assert.equal(sessionStep(level('aal2', 'aal2', [{ method: 'totp', timestamp: t * 1000 }]), t), 'code');
});

test('no code path creates accounts or reads the role from the token', () => {
  const sources = [];
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => entry.isDirectory() ? walk(path.join(dir, entry.name))
    : /\.(ts|tsx)$/.test(entry.name) && sources.push([path.join(dir, entry.name), fs.readFileSync(path.join(dir, entry.name), 'utf8')]));
  walk(path.join(root, 'src'));
  assert.deepEqual(sources.filter(([, text]) => /\bsignUp\(|admin\.createUser\(|inviteUserByEmail\(/.test(text)).map(([file]) => file), []);
  assert.deepEqual(sources.filter(([, text]) => /claims\??\.app_metadata|claims\??\.user_role/.test(text)).map(([file]) => file), []);
});
