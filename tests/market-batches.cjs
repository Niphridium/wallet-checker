/* Wave MS1 «Импорт и входящие» in PGlite over every migration, and through the real route api/market (03-market.md «Тесты
   первыми»: market tests 1, 2, 10–14 and 17, the core's part of 8, and the SQL rule of 05-app.md «Где что лежит»). The
   route runs with its real ownerRoute, requestOwner and SQL functions; only Supabase Auth is a fixture, and the storage
   client answers from PGlite as the server role. Every file here is the invented one (data/market/invented.ndjson). */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const migrations = path.join(root, 'supabase', 'migrations');
const MiB = 1024 * 1024;
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const BYTES = fs.readFileSync(path.join(root, 'data/market/invented.ndjson'));
const SUM = sha(BYTES);
const EXPECTED = JSON.parse(fs.readFileSync(path.join(root, 'data/market/invented.expected.json'), 'utf8'));
const LINES = BYTES.toString('utf8').slice(0, -1).split('\n');
const HEADER = JSON.parse(LINES[0]);

/** Loads TypeScript of src with its real imports; `stubs` answers package names first. */
function sources(stubs = {}) {
  const loaded = new Map();
  function load(file) {
    const target = [file, file + '.ts', file + '.tsx', path.join(file, 'index.ts')].find(name => fs.existsSync(name) && fs.statSync(name).isFile());
    if (!target) throw new Error('No source for ' + file);
    if (!loaded.has(target)) {
      const fixture = { exports: {} };
      loaded.set(target, fixture.exports);
      const { outputText } = ts.transpileModule(fs.readFileSync(target, 'utf8'), { fileName: target,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
      new Function('require', 'module', 'exports', outputText)(name => Object.hasOwn(stubs, name) ? stubs[name]
        : name.startsWith('@/') ? load(path.join(root, 'src', name.slice(2)))
          : name.startsWith('.') ? load(path.resolve(path.dirname(target), name)) : require(name), fixture, fixture.exports);
    }
    return loaded.get(target);
  }
  return file => load(path.join(root, file));
}
const pure = sources({ 'server-only': {} });
const { readBundle } = pure('src/programs/market/import.ts');
const { bundleSignals } = pure('src/programs/market/signal.ts');
const { bundleHeader } = pure('src/programs/market/contract.ts');
const { marketEnvelope, MARKET_BASES } = pure('src/core/kinds/market.ts');

async function supabase() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz,
      created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create schema if not exists extensions; grant usage on schema public, auth to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  return db;
}
async function migrated() {
  const db = await supabase();
  for (const file of fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8')).catch(error => { throw new Error(`${file}: ${error.message}`); });
  }
  return db;
}
const rows = async (db, sql, args) => (await db.query(sql, args)).rows;
const one = async (db, sql, args) => Object.values((await rows(db, sql, args))[0])[0];
const counts = async db => Object.fromEntries(await Promise.all(['market_batches', 'core_signals', 'core_tasks', 'core_audit_log']
  .map(async table => [table, Number(await one(db, `select count(*) from public.${table}`))])));
const refused = (promise, code) => promise.then(() => assert.fail(`expected SQLSTATE ${code}`), error => assert.equal(error.code, code, error.message));
/** Every part of core_space() in bytes, the database included, and the rows of the four tables. */
const measured = async db => ({ space: Object.fromEntries((await rows(db, 'select part, bytes from public.core_space()')).map(row => [row.part, Number(row.bytes)])),
  rows: await counts(db) });
/**
 * PostgreSQL 19 (PGlite 0.6.3) makes the page of a table's visibility map the first time it reads rows freshly written: one
 * plain read of each table an import reads, so a measurement taken after it changes only by what is written.
 */
const settle = async db => { for (const table of ['market_batches', 'core_signals', 'core_tasks', 'core_audit_log']) await one(db, `select count(*) from public.${table}`); };
/** Triage tasks of the market as emit_signal opens them (table owner); created now, they spend the day's allowance. */
async function marketTasks(db, owner, tasks) {
  for (const { group, severity = 'low', count = 1, created = null } of tasks) {
    await db.query(`insert into public.core_tasks (owner_id, kind, source, origin_ref, title, priority, opened_severity, max_severity, signal_count, created_at)
      values ($1, 'triage', 'market', $2, 'market.situation', 'low', $3, $3, $4, coalesce($5::timestamptz, now()))`, [owner, group, severity, count, created]);
  }
}
/** Spends `high` strong and `shared` other new tasks of the owner's allowance today, on pairs no file of this test names. */
const spend = (db, owner, { high, shared }) => marketTasks(db, owner, [
  ...Array.from({ length: high }, (_, n) => ({ group: `market:syn-spent:H${n}USDT:2026-12-17`, severity: 'high' })),
  ...Array.from({ length: shared }, (_, n) => ({ group: `market:syn-spent:S${n}USDT:2026-12-17` })),
]);
/** Fills the owner's journal of today for one kind of actor up to the 2,000 rows of core_audit_chain (table owner). */
async function fillJournal(db, owner, actor) {
  const have = Number(await one(db, `select count(*) from public.core_audit_log where owner_id = $1 and actor_kind = $2 and action not like 'legacy.%'
    and at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'`, [owner, actor]));
  await db.query(actor === 'owner'
    ? `insert into public.core_audit_log (owner_id, actor_kind, actor_id, action, object_kind, object_id, detail)
        select $1, 'owner', $1, 'list.change', 'list', gen_random_uuid()::text, '{"probe":true}' from generate_series(1, $2::int)`
    : `insert into public.core_audit_log (owner_id, actor_kind, actor_id, action, object_kind, object_id, detail)
        select $1, 'system', null, 'evidence.mismatch', 'case', gen_random_uuid()::text, '{"probe":true}' from generate_series(1, $2::int)`, [owner, 2000 - have]);
}

/** The SQL call of the route: the checked file and one envelope per line, in file order. */
function prepared(bytes = BYTES, id = crypto.randomUUID()) {
  const bundle = readBundle(new Uint8Array(bytes), sha(bytes));
  assert.ok(bundle.ok, JSON.stringify(bundle));
  return { id, body: Buffer.from(bytes).toString('utf8'), sum: bundle.sha256, signals: bundleSignals({ id, sha256: bundle.sha256 }, bundle) };
}
const importBatch = (db, owner, file) => one(db, 'select public.import_market_batch($1, $2, $3, $4, $5::jsonb)',
  [owner, file.id, file.body, file.sum, JSON.stringify(file.signals)]);
/** A file of its header only, another one for every `n`: 0 situations, so nothing reaches «Входящие». */
function headerOnly(n) {
  const header = { ...HEADER, exportedAt: `2026-12-16T20:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}Z`,
    counts: { situations: 0, notSelected: { low: 0, below_cut: 0, open_not_settled: 0 }, pairs: [] } };
  return Buffer.from(JSON.stringify(header) + '\n');
}
/** The invented file with another export time: the same situations, other bytes. */
const exportedAgain = n => Buffer.from(BYTES.toString('utf8').replace('"exportedAt":"2026-12-16T20:00:00Z"', `"exportedAt":"2026-12-16T21:00:${String(n).padStart(2, '0')}Z"`));

/** Replaces the caps for one test, the way PT-13 does it on the real database; returns the restore. */
async function substituteCaps(db, caps) {
  const original = await one(db, `select pg_get_functiondef('public.core_space_caps()'::regprocedure)`);
  const values = Object.entries(caps).map(([part, bytes]) => `('${part}', ${BigInt(bytes)}::bigint)`).join(', ');
  await db.exec(`create or replace function public.core_space_caps() returns table(part text, cap bigint)
    language sql stable set search_path = '' as $$ values ${values} $$;`);
  return () => db.exec(original);
}
const CAPS = { database: 400 * MiB, reserve: 450 * MiB, guest_copies: 60 * MiB, cases: 100 * MiB, cases_day: 20 * MiB, audit: 20 * MiB,
  signals: 30 * MiB, flows: 50 * MiB, other: 60 * MiB, market: 40 * MiB };

// The route: the session of Supabase Auth is a fixture (as in tests/second-factor.cjs); every query goes to PGlite.
const OWNER = '00000000-0000-4000-8000-0000000000a1', OTHER = '00000000-0000-4000-8000-0000000000b2';
const MAIN = '00000000-0000-4000-8000-0000000000f1', BACKUP = '00000000-0000-4000-8000-0000000000f2';
const now = () => Math.floor(Date.now() / 1000);
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
/** The one signature the Auth fixture takes, as Supabase Auth takes only its own. */
const SIGNATURE = 'c2lnbmF0dXJl';
const claims = (secondsAgo, sub) => ({ sub, role: 'authenticated', aal: 'aal2',
  amr: [{ method: 'totp', timestamp: now() - secondsAgo }, { method: 'password', timestamp: now() - 86_400 }] });
const token = (secondsAgo, sub = OWNER) => `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64(claims(secondsAgo, sub))}.${SIGNATURE}`;
const factor = id => ({ id, status: 'verified', factor_type: 'totp', friendly_name: id.slice(-2) });

/** PostgREST as far as the route uses it: rpc(), and select with eq, in and maybeSingle. `log` names every call. */
function storage(db, log) {
  const value = item => item !== null && typeof item === 'object' ? JSON.stringify(item) : item;
  const table = name => {
    let columns = '*';
    const filters = [];
    const run = async single => {
      log.push(`from ${name}`);
      const where = filters.map((filter, index) => filter.list ? `${filter.column} = any($${index + 1}::text[])` : `${filter.column} = $${index + 1}`);
      const params = filters.map(filter => filter.list ? `{${filter.value.map(item => `"${item}"`).join(',')}}` : filter.value);
      const found = await rows(db, `select ${columns} from public.${name}${where.length ? ` where ${where.join(' and ')}` : ''}`, params);
      return { data: single ? found[0] ?? null : found, error: null };
    };
    const query = {
      select(list) { columns = list; return query; },
      eq(column, item) { filters.push({ column, value: item }); return query; },
      in(column, list) { filters.push({ column, value: list, list: true }); return query; },
      maybeSingle: () => run(true),
      then: (resolve, reject) => run(false).then(resolve, reject),
    };
    return query;
  };
  return { createClient: () => ({
    auth: { getUser: async jwt => {
      // As Supabase Auth: a token with another signature, or one that names the algorithm `none`, has no user, so the claims
      // of a forged token never reach the owner check (security review of MS1, L-4).
      const [head, body, signature] = jwt.split('.');
      let alg = null;
      try { alg = JSON.parse(Buffer.from(head, 'base64url').toString('utf8')).alg; } catch { /* Refused below. */ }
      if (alg !== 'ES256' || signature !== SIGNATURE) return { data: { user: null }, error: { message: 'invalid JWT', status: 403 } };
      const { sub } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return { data: { user: { id: sub, app_metadata: { provider: 'email', role: 'owner', factors: [MAIN, BACKUP] }, factors: [factor(MAIN), factor(BACKUP)] } }, error: null };
    } },
    rpc: async (name, args) => {
      log.push(`rpc ${name}`);
      const keys = Object.keys(args);
      try {
        const data = await one(db, `select public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(', ')})`, keys.map(key => value(args[key])));
        return { data, error: null };
      } catch (error) {
        return { data: null, error: { code: error.code, message: error.message } };
      }
    },
    from: table,
  }) };
}

/** A body that never ends, 64 KiB a pull, made only when read; `state` says how much was pulled and whether it was let go. */
function endless(chunk = 64 * 1024) {
  const state = { bytes: 0, cancelled: false };
  const stream = new ReadableStream({
    pull(controller) { state.bytes += chunk; controller.enqueue(new Uint8Array(chunk).fill(0x41)); },
    cancel() { state.cancelled = true; },
  }, { highWaterMark: 0 });
  return { stream, state };
}

/** The handlers of src/app/api/market/route.ts over this database; `call` answers status and JSON body. */
async function route(db) {
  Object.assign(process.env, { SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'fixture-secret', SUPABASE_PUBLISHABLE_KEY: 'fixture-public' });
  for (const id of [OWNER, OTHER]) await db.query('insert into auth.users(id) values ($1) on conflict do nothing', [id]);
  await db.exec('set role service_role');
  const log = [];
  const handlers = sources({ 'server-only': {}, '@supabase/supabase-js': storage(db, log) })('src/app/api/market/route.ts');
  const call = async ({ method = 'GET', query = '', jwt = token(60), body, headers = {} } = {}) => {
    const init = { method, body, headers: { authorization: `Bearer ${jwt}`, ...headers } };
    if (body instanceof ReadableStream) init.duplex = 'half';
    const request = new Request(`https://nexus.invalid/api/market${query}`, init);
    const reply = await handlers[method](request);
    return { status: reply.status, body: await reply.json() };
  };
  const upload = (bytes = BYTES, jwt = token(60), sum = sha(bytes)) =>
    call({ method: 'POST', jwt, body: bytes, headers: { 'content-type': 'application/x-ndjson', 'x-bundle-sha256': sum } });
  return { call, upload, log };
}

test('market 1: the invented file through the route: one batch, the expected signals, a task per pair and UTC day', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const { upload, call, log } = await route(db);
  const answer = await upload();
  assert.equal(answer.status, 201, JSON.stringify(answer.body));
  const { batch, ...rest } = answer.body;
  assert.match(batch, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(rest, { result: 'imported', items: 43, stored: 43, duplicate: 0, tasks: 9, opened: 9 });
  assert.deepEqual(log.filter(entry => entry.startsWith('rpc ')), ['rpc import_market_batch']);
  assert.deepEqual(await counts(db), { market_batches: 1, core_signals: 43, core_tasks: 9, core_audit_log: 10 });

  // The exact bytes and their sum, the sum of every line, the header columns.
  const [stored] = await rows(db, `select body, sha256, venue, data_kind, basis, items, line_sha256, counts, observed_from, observed_until
    from public.market_batches`);
  assert.equal(stored.body, BYTES.toString('utf8'));
  assert.equal(stored.sha256, SUM);
  assert.deepEqual(stored.line_sha256, LINES.map(sha));
  assert.deepEqual([stored.venue, stored.data_kind, stored.basis, stored.items], ['syn-demo', 'synthetic', 'synthetic', 43]);
  assert.deepEqual(JSON.parse(stored.counts), HEADER.counts);
  assert.deepEqual([stored.observed_from.toISOString(), stored.observed_until.toISOString()],
    [HEADER.observedFrom.replace('Z', '.000Z'), HEADER.observedUntil.replace('Z', '.000Z')]);

  // The signals: by strength as the expected file says; each one names this batch and its exact line, and reads as its kind.
  const signals = await rows(db, 'select body, severity, kind, source, data_kind, group_key, subject_keys from public.core_signals order by body::jsonb->\'sourceRef\'->>\'item\'');
  assert.deepEqual(Object.fromEntries(['high', 'medium', 'low'].map(level => [level, signals.filter(row => row.severity === level).length])),
    { high: EXPECTED.signals.high, medium: EXPECTED.signals.medium, low: EXPECTED.signals.low });
  for (const row of signals) {
    const envelope = marketEnvelope.parse(JSON.parse(row.body));
    const line = Number(envelope.sourceRef.item);
    assert.deepEqual(envelope.sourceRef, { kind: 'market_batch', id: batch, sha256: SUM, item: String(line), itemSha256: sha(LINES[line - 1]) });
    assert.equal(envelope.dedupeKey, `market:${JSON.parse(LINES[line - 1]).id}`);
    assert.deepEqual([row.kind, row.source, row.data_kind, row.group_key, row.subject_keys], ['market.situation', 'market', 'synthetic', envelope.groupKey, envelope.subjects]);
  }
  // The tasks: one per pair and UTC day, as the expected file lists them.
  const tasks = await rows(db, `select origin_ref, signal_count, max_severity, source, kind, state from public.core_tasks order by origin_ref`);
  assert.deepEqual(tasks.map(row => ({ groupKey: row.origin_ref, signals: row.signal_count, severity: row.max_severity })), EXPECTED.tasks);
  assert.ok(tasks.every(row => row.source === 'market' && row.kind === 'triage' && row.state === 'open'));
  // The journal: one row of the import with its numbers; each new task wrote its own row (C2).
  const journal = await rows(db, `select action, actor_kind, object_kind, object_id, detail from public.core_audit_log where owner_id = $1 order by seq`, [OWNER]);
  assert.deepEqual(journal.map(row => row.action).sort(), ['market.import', ...Array(9).fill('task.open')].sort());
  const imported = journal.find(row => row.action === 'market.import');
  assert.deepEqual([imported.actor_kind, imported.object_kind, imported.object_id], ['owner', 'batch', batch]);
  assert.deepEqual(JSON.parse(imported.detail), { sha256: SUM, bytes: BYTES.length, items: 43, stored: 43, duplicate: 0, tasks: 9, opened: 9 });
  assert.equal((await one(db, 'select public.verify_core_audit($1, 1)', [OWNER])).ok, true);

  // The pages read what was stored: the list, the batch with its 43 lines and their tasks, one line as its signal.
  const list = await call({ query: '?batches' });
  assert.equal(list.status, 200);
  assert.equal(list.body.next, null);
  assert.deepEqual(list.body.rows.map(row => [row.id, row.venue, row.dataKind, row.items, row.counts.situations, row.sha256]), [[batch, 'syn-demo', 'synthetic', 43, 54, SUM]]);
  const page = await call({ query: `?batch=${batch}` });
  assert.equal(page.status, 200);
  assert.deepEqual(page.body.check, { matches: true, computed: SUM, stored: SUM, journal: SUM });
  assert.equal(page.body.situations.length, 43);
  assert.deepEqual(page.body.situations.map(row => row.line), LINES.slice(1).map((_, index) => index + 2));
  const taskIds = new Map((await rows(db, 'select dedupe_key, task_id from public.core_signals')).map(row => [row.dedupe_key, row.task_id]));
  for (const row of page.body.situations) assert.equal(row.task, taskIds.get(`market:${row.id}`), row.id);
  assert.equal(page.body.header.gaps.length, HEADER.gaps.length);
  const line = await call({ query: `?batch=${batch}&item=3` });
  assert.equal(line.status, 200);
  const third = JSON.parse(signals.find(row => JSON.parse(row.body).sourceRef.item === '3').body);
  assert.deepEqual(line.body.signal, third, 'the line page shows the very signal «Входящие» holds');
  assert.equal(line.body.task, taskIds.get(third.dedupeKey));
  assert.deepEqual(line.body.check.line, { computed: sha(LINES[2]), stored: sha(LINES[2]) });
  await db.close();
});

test('market 2: the same bytes twice answer `exists`: 0 new rows in the three tables and in the journal', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const { upload, log } = await route(db);
  const first = await upload();
  assert.equal(first.status, 201);
  const before = await counts(db);
  assert.equal(Number(await one(db, `select count(*) from public.core_audit_log where action = 'market.import'`)), 1);
  log.length = 0;
  const again = await upload();
  assert.equal(again.status, 200);
  assert.deepEqual(Object.keys(again.body).sort(), ['batch', 'items', 'receivedAt', 'result']);
  assert.deepEqual([again.body.result, again.body.batch, again.body.items], ['exists', first.body.batch, 43]);
  assert.deepEqual(await counts(db), before, 'nothing new: batches, signals, tasks, journal');
  assert.equal(Number(await one(db, `select count(*) from public.core_audit_log where action = 'market.import'`)), 1, 'one journal row of the import in all');
  // The same situations in another export of the file: a new batch, every signal a repeat, no new task.
  const other = await upload(exportedAgain(1));
  assert.equal(other.status, 201);
  assert.deepEqual({ ...other.body, batch: undefined }, { result: 'imported', batch: undefined, items: 43, stored: 0, duplicate: 43, tasks: 9, opened: 0 });
  assert.deepEqual(await counts(db), { ...before, market_batches: 2, core_audit_log: before.core_audit_log + 1 });
  await db.close();
});

test('market 10: no browser rights; the server role cannot change or delete a batch; a wrong sum is not inserted', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await one(db, `insert into auth.users(email) values ('owner@fixture.invalid') returning id`);
  for (const role of ['anon', 'authenticated']) {
    for (const right of ['select', 'insert', 'update', 'delete', 'truncate']) {
      assert.equal(await one(db, 'select has_table_privilege($1, \'public.market_batches\', $2)', [role, right]), false, `${role} ${right}`);
    }
    for (const fn of ['import_market_batch(uuid, uuid, text, text, jsonb)', 'list_market_batches(uuid, uuid)', 'read_market_item(uuid, uuid, integer)',
      'core_signal_fault_market(jsonb)', 'core_signal_fault(jsonb)', 'market_batches_append_only()']) {
      assert.equal(await one(db, 'select has_function_privilege($1, $2, \'execute\')', [role, `public.${fn}`]), false, `${role} ${fn}`);
    }
  }
  assert.equal(await one(db, 'select relrowsecurity from pg_class where oid = \'public.market_batches\'::regclass'), true);
  for (const right of ['update', 'delete', 'truncate']) {
    assert.equal(await one(db, 'select has_table_privilege(\'service_role\', \'public.market_batches\', $1)', [right]), false, right);
  }
  await db.exec('set role service_role');
  const file = prepared();
  assert.equal((await importBatch(db, owner, file)).result, 'imported');
  await refused(db.query('update public.market_batches set venue = \'syn-other\''), '42501');
  await refused(db.query('delete from public.market_batches'), '42501');
  // A row whose sum is not the sum of its text, or a text that is not printable ASCII, never goes in.
  const insert = (body, sum, dataKind = 'synthetic', basis = 'synthetic', venue = 'syn-demo') => db.query(`insert into public.market_batches (id, owner_id,
      body, sha256, contract, data_kind, basis, venue, observed_from, observed_until, items, line_sha256, counts) values ($1, $2, $3, $4,
      'market-bundle/1', $5, $6, $7, '2026-11-02T00:00:00Z', '2026-11-05T00:00:00Z', 0, $8::text[], '{}')`,
    [crypto.randomUUID(), owner, body, sum, dataKind, basis, venue, `{${sha(body.slice(0, -1))}}`]);
  const header = headerOnly(1).toString('utf8');
  await refused(insert(header, 'f'.repeat(64)), '23514');
  await refused(insert(header.replace('syn-demo', 'syn-dеmo'), sha(header.replace('syn-demo', 'syn-dеmo'))), '23514');
  await refused(db.query('select public.import_market_batch($1, $2, $3, $4, \'[]\'::jsonb)', [owner, crypto.randomUUID(), header, 'f'.repeat(64)]), '22023');
  // The table holds the rules of the format on its own (security review of MS1, L-2 and L-4): public data never with a
  // `syn-` venue or the basis `synthetic`, invented data never without them, and the basis only from the format's closed
  // list, so no basis of a licensed or unchecked source (binance_api, chainalysis) goes in.
  const breaks = async (constraint, ...columns) => {
    const error = await insert(header, sha(header), ...columns).then(() => null, caught => caught);
    assert.ok(error, `${columns.join(' / ')} went in`);
    assert.deepEqual([error.code, error.message.includes(`"${constraint}"`)], ['23514', true], `${columns.join(' / ')}: ${error.message}`);
  };
  await breaks('market_batches_synthetic_basis', 'public', 'synthetic', 'syn-demo');
  await breaks('market_batches_synthetic_basis', 'public', 'synthetic', 'binance');
  await breaks('market_batches_synthetic_venue', 'synthetic', 'synthetic', 'binance');
  for (const basis of ['binance_api', 'chainalysis', 'binance_vision']) {
    await breaks('market_batches_basis_check', 'public', basis, 'binance');
    await breaks('market_batches_basis_check', 'synthetic', basis, 'syn-demo');
  }
  const listed = await one(db, `select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.market_batches'::regclass
    and conname = 'market_batches_basis_check'`);
  assert.deepEqual([...listed.matchAll(/'([^']*)'/g)].map(match => match[1]), [...MARKET_BASES], 'the list of the table is the list of the format');
  assert.deepEqual([...bundleHeader.shape.basis.options], [...MARKET_BASES]);
  // The table owner too: the trigger refuses every change of a stored batch.
  await db.exec('reset role');
  await refused(db.query('update public.market_batches set venue = \'syn-other\''), 'WC403');
  await refused(db.query('delete from public.market_batches'), 'WC403');
  await refused(db.query('truncate public.market_batches'), 'WC403');
  assert.equal(Number(await one(db, 'select count(*) from public.market_batches')), 1);
  await db.close();
});

test('market 11: owner B with the numbers of owner A gets nothing, through every function and the route', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const { upload, call } = await route(db);
  const mine = await upload();
  assert.equal(mine.status, 201);
  const batch = mine.body.batch;
  const before = await counts(db);
  assert.deepEqual(await one(db, 'select public.list_market_batches($1, null)', [OTHER]), { rows: [], next: null });
  assert.deepEqual(await one(db, 'select public.list_market_batches($1, $2)', [OTHER, batch]), { rows: [], next: null });
  for (const line of [1, 2, 44]) assert.equal(await one(db, 'select public.read_market_item($1, $2, $3)', [OTHER, batch, line]), null);
  assert.equal(await one(db, 'select public.read_market_item($1, $2, 45)', [OWNER, batch]), null, 'a line past the file is nothing');
  // B's import that names A's batch number writes nothing.
  await refused(importBatch(db, OTHER, prepared(BYTES, batch)), '23505');
  assert.deepEqual(await counts(db), before);
  // Through the route: B's list is empty, A's batch and line are not found for B, and nothing was written for anyone.
  const other = token(60, OTHER);
  assert.deepEqual((await call({ query: '?batches', jwt: other })).body, { rows: [], next: null });
  assert.deepEqual(await call({ query: `?batch=${batch}`, jwt: other }), { status: 404, body: { error: 'not_found' } });
  assert.deepEqual(await call({ query: `?batch=${batch}&item=2`, jwt: other }), { status: 404, body: { error: 'not_found' } });
  assert.deepEqual(await counts(db), before);
  // B's own file of the same bytes is B's batch, with B's signals and tasks; A sees one batch still.
  const theirs = await upload(BYTES, other);
  assert.equal(theirs.status, 201);
  assert.notEqual(theirs.body.batch, batch);
  assert.deepEqual((await call({ query: '?batches' })).body.rows.map(row => row.id), [batch]);
  assert.equal(Number(await one(db, 'select count(*) from public.core_tasks where owner_id = $1', [OTHER])), 9);
  // No function can be called by a browser role.
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`reset role; set role ${role}`);
    await refused(db.query('select public.list_market_batches($1, null)', [OWNER]), '42501');
    await refused(db.query('select public.read_market_item($1, $2, 2)', [OWNER, batch]), '42501');
    await refused(db.query('select public.import_market_batch($1, $2, $3, $4, \'[]\'::jsonb)', [OWNER, crypto.randomUUID(), 'x\n', sha('x\n')]), '42501');
    await refused(db.query('select count(*) from public.market_batches'), '42501');
  }
  await db.close();
});

test('market 12: the sixth batch of a UTC day and a batch past 40 MB answer 409; the import holds the owner lock before it reads', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const { upload, log } = await route(db);
  for (let n = 1; n <= 5; n += 1) assert.equal((await upload(headerOnly(n))).status, 201, String(n));
  const before = await counts(db);
  log.length = 0;
  assert.deepEqual(await upload(headerOnly(6)), { status: 409, body: { error: 'batch_limit', used: 5, limit: 5 } });
  assert.deepEqual(await counts(db), before);
  // The same bytes again are still `exists`, past the limit of the day.
  assert.equal((await upload(headerOnly(5))).body.result, 'exists');
  // Space: «Рынок: партии» full, or the 400 MB mark; the numbers say what is used and what the file would add.
  // Owner B has no batch today, so only the space can refuse B's file.
  await db.exec('reset role');
  const restore = await substituteCaps(db, { ...CAPS, market: 1 });
  await db.exec('set role service_role');
  const other = token(60, OTHER);
  const full = await upload(BYTES, other);
  assert.equal(full.status, 409);
  assert.equal(full.body.error, 'market_storage_limit');
  assert.equal(full.body.added, BYTES.length);
  assert.ok(full.body.parts.market.bytes > 1 && full.body.parts.market.cap === 1 && full.body.parts.database.cap === 400 * MiB, JSON.stringify(full.body));
  await db.exec('reset role');
  await restore();
  const mark = await substituteCaps(db, { ...CAPS, database: 1 });
  await db.exec('set role service_role');
  assert.equal((await upload(BYTES, other)).body.error, 'market_storage_limit');
  await db.exec('reset role');
  await mark();
  assert.equal(Number(await one(db, 'select count(*) from public.market_batches where owner_id = $1', [OTHER])), 0);
  // Two imports at once cannot both pass the limit: the owner's lock is taken before the sum, the space and the day are read,
  // and it is held to the end of the transaction.
  const source = await one(db, `select prosrc from pg_proc where proname = 'import_market_batch'`);
  const at = text => { const index = source.indexOf(text); assert.ok(index > 0, text); return index; };
  const lock = at('pg_advisory_xact_lock');
  for (const read of ['from public.market_batches where owner_id = p_owner and sha256', 'core_space_ok(\'market\'', 'select count(*) into used']) {
    assert.ok(lock < at(read), `the lock comes before: ${read}`);
  }
  await db.exec('set role service_role');
  await db.exec('begin');
  assert.equal((await importBatch(db, OTHER, prepared(headerOnly(7)))).result, 'imported');
  // The lock of the owner's imports (a bigint key: its high and low halves), apart from the journal's own lock.
  const held = () => one(db, `select count(*) from pg_locks l, (select pg_catalog.hashtextextended('market_import:' || $1, 0) as k) key
    where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1
      and l.classid::int8 = (key.k >> 32) & 4294967295 and l.objid::int8 = key.k & 4294967295`, [OTHER]);
  assert.equal(Number(await held()), 1);
  await db.exec('rollback');
  assert.equal(Number(await held()), 0);
  await db.close();
});

test('market 13: emit_signal answers capped on the third situation: no batch, no first two signals, the whole file undone', { timeout: 300_000 }, async () => {
  const db = await migrated();
  // The substitute answers `capped` for line 4 of the file (the third situation) and stores the others as emit_signal does.
  await db.exec(`alter function public.emit_signal(uuid, text) rename to emit_signal_real;
    create function public.emit_signal(p_owner uuid, p_body text) returns jsonb language plpgsql set search_path = '' as $$
    begin
      if (p_body::jsonb)->'sourceRef'->>'item' = '4' then return '{"result": "capped", "reason": "allowance"}'::jsonb; end if;
      return public.emit_signal_real(p_owner, p_body);
    end $$;
    grant execute on function public.emit_signal(uuid, text) to service_role;`);
  const { upload, call } = await route(db);
  const before = await counts(db);
  const answer = await upload();
  assert.equal(answer.status, 409);
  assert.equal(answer.body.error, 'daily_allowance');
  assert.equal(answer.body.line, 4);
  assert.ok(answer.body.allowance && typeof answer.body.allowance === 'object', JSON.stringify(answer.body));
  assert.deepEqual(await counts(db), before, 'no batch, no signal, no task, no journal row');
  assert.deepEqual((await call({ query: '?batches' })).body.rows, []);
  // The space of «signals» answers in its own words; nothing is stored either.
  await db.exec(`reset role; create or replace function public.emit_signal(p_owner uuid, p_body text) returns jsonb language plpgsql set search_path = '' as $$
    begin
      if (p_body::jsonb)->'sourceRef'->>'item' = '3' then return '{"result": "capped", "reason": "space"}'::jsonb; end if;
      return public.emit_signal_real(p_owner, p_body);
    end $$; set role service_role`);
  assert.deepEqual(await upload(), { status: 409, body: { error: 'signals_storage_limit', line: 3 } });
  assert.deepEqual(await counts(db), before);
  await db.exec('reset role; drop function public.emit_signal(uuid, text); alter function public.emit_signal_real(uuid, text) rename to emit_signal; set role service_role');
  assert.equal((await upload()).status, 201, 'with the real emit_signal the same file goes in whole');
  await db.close();
});

test('market 14: GET at the owner level, POST a fresh import; a code older than 15 minutes saves nothing; a bad file never reaches SQL', { timeout: 300_000 }, async () => {
  const { ROUTES, routeAccess } = pure('src/app/routes.manifest.ts');
  assert.deepEqual(ROUTES.filter(row => row.path === '/api/market'), [
    { path: '/api/market', layer: 'market', method: 'GET', access: 'owner' },
    { path: '/api/market', layer: 'market', method: 'POST', access: 'fresh', file: 'import' },
  ]);
  assert.equal(routeAccess('/api/market', 'GET'), 'owner');
  assert.equal(routeAccess('/api/market', 'POST'), 'fresh');
  const db = await migrated();
  const { upload, call, log } = await route(db);
  const old = token(16 * 60);
  assert.deepEqual(await upload(BYTES, old), { status: 401, body: { error: 'fresh_second_factor' } });
  assert.deepEqual(log, [], 'no query and no function ran');
  assert.equal(Number(await one(db, 'select count(*) from public.market_batches')), 0);
  // Reading needs the owner level only.
  assert.equal((await call({ query: '?batches', jwt: old })).status, 200);
  // A forged token that names the algorithm `none`: without a signature it never reaches Supabase Auth, with one Auth has no
  // user for it. 401 either way, before any query and before any byte of the body is read (security review of MS1, L-4).
  const none = signature => `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims(10, OWNER))}.${signature}`;
  for (const jwt of [none(''), none('x'), none(SIGNATURE)]) {
    for (const method of ['GET', 'POST']) {
      const { stream, state } = endless();
      log.length = 0;
      const answer = await call({ method, jwt, ...(method === 'GET' ? { query: '?batches' } : { body: stream, headers: { 'x-bundle-sha256': SUM } }) });
      assert.deepEqual(answer, { status: 401, body: { error: 'sign_in' } }, `${method} with the signature «${jwt.split('.')[2]}»`);
      assert.deepEqual([log, state.bytes], [[], 0]);
    }
  }
  // A body that never ends is read up to 1 MiB and one chunk, then let go: 413, nothing kept and no query.
  const { stream, state } = endless();
  log.length = 0;
  assert.deepEqual(await call({ method: 'POST', body: stream, headers: { 'x-bundle-sha256': SUM } }), { status: 413, body: { error: 'too_large' } });
  assert.ok(state.bytes > MiB && state.bytes <= MiB + 64 * 1024 && state.cancelled, JSON.stringify(state));
  assert.deepEqual(log, []);
  // A file over 1 MiB, by its header or by its bytes, answers 413; a wrong or missing sum, or a file with one byte changed,
  // answers 400; none of them reaches the database.
  log.length = 0;
  const big = Buffer.alloc(MiB + 1, 0x20);
  assert.deepEqual(await call({ method: 'POST', body: big, headers: { 'x-bundle-sha256': sha(big) } }), { status: 413, body: { error: 'too_large' } });
  assert.deepEqual(await call({ method: 'POST', body: BYTES, headers: { 'content-length': String(MiB + 1), 'x-bundle-sha256': SUM } }),
    { status: 413, body: { error: 'too_large' } });
  assert.deepEqual(await upload(BYTES, token(60), 'f'.repeat(64)), { status: 400, body: { error: 'digest_mismatch' } });
  assert.deepEqual(await call({ method: 'POST', body: BYTES }), { status: 400, body: { error: 'digest_format' } });
  const changed = Buffer.from(BYTES);
  changed[BYTES.indexOf('"risk":') + 7] ^= 1;
  assert.deepEqual(await upload(changed, token(60), SUM), { status: 400, body: { error: 'digest_mismatch' } });
  const withNotes = Buffer.from(BYTES.toString('utf8').replace('"engine":', '"notes":"x","engine":'));
  assert.deepEqual(await upload(withNotes), { status: 400, body: { error: 'unknown_field', line: 1, path: 'notes' } });
  // PostgreSQL has no year 0000: such a time is refused by the reader, not by the database with 503 (security review of MS1, L-1).
  const yearZero = Buffer.from(`${JSON.stringify({ ...JSON.parse(headerOnly(9).toString('utf8')), observedFrom: '0000-01-01T00:00:00Z',
    observedUntil: '0000-01-02T00:00:00Z', gaps: [] })}\n`);
  assert.deepEqual(await upload(yearZero), { status: 400, body: { error: 'bad_value', line: 1, path: 'observedFrom' } });
  assert.deepEqual(log.filter(entry => !entry.startsWith('rpc core_notice')), [], 'refused before any query');
  assert.equal(Number(await one(db, 'select count(*) from public.market_batches')), 0);
  // A query the route does not know is refused, and so is a repeated key.
  for (const query of ['', '?batches=1', '?batches&cursor=1', '?batch=1', `?batch=${crypto.randomUUID()}&item=1`, `?batch=${crypto.randomUUID()}&item=47`,
    `?batch=${crypto.randomUUID()}&batch=${crypto.randomUUID()}`, '?item=2', `?batch=${crypto.randomUUID()}&item=2&x=1`, '?batches&batches']) {
    assert.deepEqual(await call({ query }), { status: 400, body: { error: 'invalid_market' } }, query);
  }
  assert.deepEqual(await call({ query: `?batch=${crypto.randomUUID()}` }), { status: 404, body: { error: 'not_found' } });
  await db.close();
});

test('market 17: reading a line computes its sum again; a line changed in the database answers «не совпала» and writes it once a day', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const { upload, call } = await route(db);
  const { batch } = (await upload()).body;
  const read = line => one(db, 'select public.read_market_item($1, $2, $3)', [OWNER, batch, line]);
  const fine = await read(5);
  assert.deepEqual([fine.matches, fine.sha256, fine.stored, fine.batchSha256, fine.batchStored, fine.journal], [true, sha(LINES[4]), sha(LINES[4]), SUM, SUM, SUM]);
  assert.equal(fine.text, LINES[4]);
  assert.equal(fine.header, LINES[0]);
  const journalBefore = Number(await one(db, 'select count(*) from public.core_audit_log'));
  // Someone with the owner's rights on the database rewrites line 5 and the sum of the row; the journal still has the sum
  // of the import, and the row the sum of every line.
  await db.exec('reset role');
  const forged = BYTES.toString('utf8').replace(LINES[4], LINES[4].replace(/"risk":(\d+)/, (_, risk) => `"risk":${(Number(risk) + 1) % 100}`));
  assert.notEqual(forged, BYTES.toString('utf8'));
  await db.exec('alter table public.market_batches disable trigger market_batches_no_update');
  await db.query('update public.market_batches set body = $1, sha256 = $2 where id = $3', [forged, sha(forged), batch]);
  await db.exec('alter table public.market_batches enable trigger market_batches_no_update');
  await db.exec('set role service_role');
  const tampered = await read(5);
  assert.equal(tampered.matches, false);
  assert.equal(tampered.stored, sha(LINES[4]));
  assert.notEqual(tampered.sha256, tampered.stored);
  assert.deepEqual([tampered.batchStored, tampered.journal], [sha(forged), SUM]);
  // One row `evidence.mismatch` for the line; reading it again the same UTC day writes no second one.
  await read(5);
  const page = await call({ query: `?batch=${batch}&item=5` });
  assert.equal(page.status, 200);
  assert.deepEqual([page.body.check.matches, page.body.signal, page.body.check.journal], [false, null, SUM]);
  const rowsAfter = await rows(db, `select actor_kind, action, object_kind, object_id, detail from public.core_audit_log where seq > 0 order by seq desc limit 1`);
  assert.equal(Number(await one(db, 'select count(*) from public.core_audit_log')), journalBefore + 1);
  // A row of the site, as the core counts mismatches (20261217020000; security review of MS1, L-3).
  assert.deepEqual([rowsAfter[0].actor_kind, rowsAfter[0].action, rowsAfter[0].object_kind, rowsAfter[0].object_id], ['system', 'evidence.mismatch', 'batch', batch]);
  assert.deepEqual(JSON.parse(rowsAfter[0].detail), { line: 5, sha256: sha(forged), computed: sha(forged), journal: SUM, lineSha256: sha(LINES[4]),
    lineComputed: tampered.sha256 });
  // The whole file is no longer the one of the import: every line of it says so, and its page lists no line.
  assert.equal((await read(2)).matches, false);
  const whole = await call({ query: `?batch=${batch}` });
  assert.deepEqual([whole.body.check.matches, whole.body.situations, whole.body.header], [false, [], null]);
  assert.equal((await one(db, 'select public.verify_core_audit($1, 1)', [OWNER])).ok, true, 'the chain of the journal still holds');
  await db.close();
});

test('market 17 on a full day: a changed line is still answered «не совпала» when the journal of the owner or of the site, or the database, is full', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const { upload, call } = await route(db);
  const { batch } = (await upload()).body;
  // Someone with the owner's rights on the database changes the stored sums of lines 6, 7 and 8.
  await db.exec('reset role');
  await db.exec('alter table public.market_batches disable trigger market_batches_no_update');
  await db.query(`update public.market_batches set line_sha256[6] = repeat('b', 64), line_sha256[7] = repeat('c', 64), line_sha256[8] = repeat('d', 64)
    where id = $1`, [batch]);
  await db.exec('alter table public.market_batches enable trigger market_batches_no_update');
  const written = async () => (await rows(db, `select actor_kind, detail::jsonb->>'line' as line from public.core_audit_log
    where action = 'evidence.mismatch' and object_kind = 'batch' order by seq`)).map(row => `${row.actor_kind} ${row.line}`);
  const shown = async line => {
    await db.exec('set role service_role');
    const page = await call({ query: `?batch=${batch}&item=${line}` });
    await db.exec('reset role');
    assert.equal(page.status, 200, `line ${line}: ${JSON.stringify(page.body)}`);
    assert.deepEqual([page.body.check.matches, page.body.check.line.stored, page.body.signal], [false, { 6: 'b', 7: 'c', 8: 'd' }[line].repeat(64), null]);
  };
  // The owner's 2,000 rows of the day are used up: a mismatch is a row of the site, so it is written all the same.
  await fillJournal(db, OWNER, 'owner');
  await shown(6);
  assert.deepEqual(await written(), ['system 6']);
  // The database at its 450 MiB reserve, then the site's 2,000 rows used up: the line is answered, and its row waits for a
  // read on a later day.
  const restore = await substituteCaps(db, { ...CAPS, reserve: 1 });
  await shown(7);
  await restore();
  await fillJournal(db, OWNER, 'system');
  await shown(8);
  assert.deepEqual(await written(), ['system 6']);
  assert.equal((await one(db, 'select public.verify_core_audit($1, 1)', [OWNER])).ok, true, 'the chain of the journal still holds');
  await db.close();
});

test('M-1: a file that does not fit is refused before anything is written: 50 posts with the allowance spent, the owner\'s or the site\'s journal full change no part, no size and no row', { timeout: 600_000 }, async () => {
  for (const [name, prepare, answer] of [
    ['allowance spent', db => spend(db, OWNER, { high: 10, shared: 40 }), { status: 409, body: { error: 'daily_allowance', line: 2, allowance: { high: 0, shared: 0 } } }],
    ['owner\'s journal full', db => fillJournal(db, OWNER, 'owner'), { status: 429, body: { error: 'audit_daily_limit' } }],
    ['site\'s journal full', db => fillJournal(db, OWNER, 'system'), { status: 429, body: { error: 'audit_daily_limit' } }],
  ]) {
    const db = await migrated();
    const { upload, log } = await route(db);
    await db.exec('reset role');
    await prepare(db);
    await settle(db);
    await db.exec('set role service_role');
    const before = await measured(db);
    log.length = 0;
    for (let n = 1; n <= 50; n += 1) assert.deepEqual(await upload(), answer, `${name}, post ${n}`);
    assert.deepEqual(log, Array(50).fill('rpc import_market_batch'), name);
    // pg_total_relation_size of every part and pg_database_size: a dead row of an undone import would show here.
    assert.deepEqual(await measured(db), before, name);
    await db.close();
  }
});

test('M-1: the check before the first write counts as emit_signal does: repeats and open tasks with room take no allowance; a task that fills up opens the next', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const { upload } = await route(db);
  const [THIRD, FOURTH] = ['00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000d4'];
  await db.exec('reset role');
  for (const id of [THIRD, FOURTH]) await db.query('insert into auth.users(id) values ($1)', [id]);
  // The tasks the invented file opens: per pair and UTC day, one of the class of its first line.
  const { signals } = prepared();
  const lines = new Map();
  for (const [index, signal] of signals.entries()) lines.set(signal.groupKey, [...(lines.get(signal.groupKey) ?? []), { line: index + 2, high: signal.severity === 'high' }]);
  const firstHigh = [...lines.values()].filter(group => group[0].high).map(group => group[0].line);
  const high = firstHigh.length, shared = lines.size - high;
  assert.deepEqual([high, shared], [3, 6]);
  const refusedAsIs = async (owner, answer) => {
    await settle(db);
    await db.exec('set role service_role');
    const before = await measured(db);
    assert.deepEqual(await upload(BYTES, token(60, owner)), answer);
    assert.deepEqual(await measured(db), before, 'nothing written, not even a dead row');
    await db.exec('reset role');
  };
  // One strong task short: refused at the line of the strong task past the allowance.
  await spend(db, OTHER, { high: 10 - high + 1, shared: 40 - shared });
  await refusedAsIs(OTHER, { status: 409, body: { error: 'daily_allowance', line: firstHigh.at(-1), allowance: { high: high - 1, shared } } });
  // Exactly the allowance the file needs: imported whole, and the allowance is spent.
  await spend(db, OWNER, { high: 10 - high, shared: 40 - shared });
  await db.exec('set role service_role');
  const first = await upload();
  assert.deepEqual([first.status, first.body.stored, first.body.opened], [201, 43, 9]);
  assert.deepEqual(await one(db, 'select public.core_signal_allowance($1, \'market\')', [OWNER]), { high: 0, shared: 0 });
  // Its tasks closed, the same situations in another export are repeats: they need no allowance.
  await db.exec('reset role');
  await db.query(`update public.core_tasks set state = 'done', disposition = 'explained' where owner_id = $1 and source = 'market'`, [OWNER]);
  await db.exec('set role service_role');
  const again = await upload(exportedAgain(1));
  assert.deepEqual({ ...again.body, batch: undefined }, { result: 'imported', batch: undefined, items: 43, stored: 0, duplicate: 43, tasks: 9, opened: 0 });
  // A third owner with an open task of yesterday for every pair and day of the file and today's allowance spent: every
  // signal joins its task.
  await db.exec('reset role');
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  await marketTasks(db, THIRD, [...lines.keys()].map(group => ({ group, created: yesterday })));
  await spend(db, THIRD, { high: 10, shared: 40 });
  await db.exec('set role service_role');
  const joined = await upload(BYTES, token(60, THIRD));
  assert.deepEqual({ ...joined.body, batch: undefined }, { result: 'imported', batch: undefined, items: 43, stored: 43, duplicate: 0, tasks: 9, opened: 0 });
  // A fourth owner the same, but the task of the first pair and day holds 149 signals: its first line fills it, its second
  // would open the next task, past the allowance. Refused before anything is written.
  await db.exec('reset role');
  const [full, ...others] = [...lines.keys()];
  await marketTasks(db, FOURTH, [{ group: full, count: 149, created: yesterday }, ...others.map(group => ({ group, created: yesterday }))]);
  await spend(db, FOURTH, { high: 10, shared: 40 });
  await refusedAsIs(FOURTH, { status: 409, body: { error: 'daily_allowance', line: lines.get(full)[1].line, allowance: { high: 0, shared: 0 } } });
  await db.close();
});

test('market 8, the core part: emit_signal refuses a market envelope outside its closed lists; every built envelope passes', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await one(db, `insert into auth.users(email) values ('owner@fixture.invalid') returning id`);
  const { signals } = prepared();
  for (const signal of signals) {
    assert.equal(await one(db, 'select public.core_signal_fault($1::jsonb)', [JSON.stringify(signal)]), null, signal.dedupeKey);
    assert.ok(marketEnvelope.safeParse(signal).success, signal.dedupeKey);
  }
  const base = signals.find(signal => signal.severity === 'high');
  const partial = signals.find(signal => signal.coverage.state === 'partial');
  const change = (signal, edit) => { const copy = structuredClone(signal); edit(copy); return copy; };
  const faults = {
    unknown_field: change(base, s => { s.notes = 'x'; }),
    sourceRef: change(base, s => { s.sourceRef.item = '1'; }),
    rule: change(base, s => { s.rule.code = 'OBK-01'; }),
    subjects: change(base, s => { s.subjects[0] = 'instrument:syn-demo:SYN9USDT'; }),
    dataKind: change(base, s => { s.dataKind = 'public'; }),
    severity: change(partial, s => { s.severity = 'high'; }),
    dedupeKey: change(base, s => { s.dedupeKey = `${s.dedupeKey}x`; }),
    groupKey: change(base, s => { s.groupKey = s.groupKey.replace(/\d{2}$/, '09'); }),
    facts: change(base, s => { s.facts.basis = 'binance_vision'; }),
  };
  for (const [fault, envelope] of Object.entries(faults)) {
    assert.equal(await one(db, 'select public.core_signal_fault($1::jsonb)', [JSON.stringify(envelope)]), fault, fault);
    await refused(db.query('select public.emit_signal($1, ($2::jsonb)::text)', [owner, JSON.stringify(envelope)]), '22023');
  }
  // The basis comes from the closed list of the format, the list of market_batches.basis, in public data too: no basis of
  // a licensed or unchecked source gets in (security review of MS1, L-2).
  const asPublic = (signal, basis) => change(signal, s => {
    const [, , pair, minute] = s.subjects[1].split(':');
    Object.assign(s, { dataKind: 'public', subjects: [`instrument:binance:${pair}`, `situation:binance:${pair}:${minute}`],
      dedupeKey: `market:binance:${pair}:${minute}`, groupKey: `market:binance:${pair}:${s.occurredAt.slice(0, 10)}` });
    s.facts.basis = basis;
  });
  for (const basis of ['binance_api', 'chainalysis']) {
    for (const envelope of [asPublic(base, basis), change(base, s => { s.facts.basis = basis; })]) {
      assert.equal(await one(db, 'select public.core_signal_fault($1::jsonb)', [JSON.stringify(envelope)]), 'facts', `${envelope.dataKind} ${basis}`);
      await refused(db.query('select public.emit_signal($1, ($2::jsonb)::text)', [owner, JSON.stringify(envelope)]), '22023');
      assert.equal(marketEnvelope.safeParse(envelope).success, false, `${envelope.dataKind} ${basis}`);
    }
  }
  assert.deepEqual([...marketEnvelope.shape.facts.shape.basis.options], [...MARKET_BASES]);
  assert.equal(Number(await one(db, 'select count(*) from public.core_signals')), 0, 'no envelope above was stored');
  // The rule of the C2 review for names, for every source: no control, direction or invisible mark. A market envelope has
  // no free text; each of its strings matches an ASCII pattern, so a mark anywhere is refused.
  for (const [fault, envelope] of [
    ['rule', change(base, s => { s.rule.version = `${s.rule.version}\u202e`; })],
    ['subjects', change(base, s => { s.subjects[1] = s.subjects[1].replace('situation:', 'situation:\u2066'); })],
    ['occurredAt', change(base, s => { s.occurredAt = `${s.occurredAt}\u0007`; })],
    ['facts', change(base, s => { s.facts.basis = 'synthetic\u200e'; })],
    ['facts', change(base, s => { s.facts.engine.version = `${s.facts.engine.version}\ufeff`; })],
  ]) {
    assert.equal(await one(db, 'select public.core_signal_fault($1::jsonb)', [JSON.stringify(envelope)]), fault, fault);
    assert.equal(marketEnvelope.safeParse(envelope).success, false, fault);
  }
  // The radar's envelopes keep their own checks: one of the radar passes, and neither source takes the other's kind.
  const radar = { v: 1, source: 'monitor', sourceRef: { kind: 'report', id: crypto.randomUUID(), sha256: 'a'.repeat(64) }, kind: 'wallet.risk_changed',
    rule: { code: 'monitor.flag', version: 1 }, coRules: [], severity: 'medium', dataKind: 'synthetic', subjects: ['wallet:tron:TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm'],
    occurredAt: null, detectedAt: '2026-12-17T00:00:00.000Z', coverage: { state: 'complete', notes: [] }, dedupeKey: 'test:radar',
    groupKey: 'wallet:tron:TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm', facts: { level: 'medium', score: 40, reasons: [{ kind: 'flag', code: 'MIXER_EXPOSURE' }] } };
  assert.equal(await one(db, 'select public.core_signal_fault($1::jsonb)', [JSON.stringify(radar)]), null);
  assert.notEqual(await one(db, 'select public.core_signal_fault($1::jsonb)', [JSON.stringify({ ...radar, kind: 'market.situation' })]), null);
  assert.notEqual(await one(db, 'select public.core_signal_fault($1::jsonb)', [JSON.stringify({ ...base, source: 'monitor' })]), null);
  assert.notEqual(await one(db, 'select public.core_signal_fault($1::jsonb)', [JSON.stringify({ ...radar, source: 'market' })]), null);
  await db.close();
});

test('SQL of the market names no table of Relay\'s flows or of the money trace, and theirs none of the market (05-app.md)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const functions = await rows(db, `select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`);
  const market = functions.filter(fn => /market/.test(fn.proname));
  assert.deepEqual(market.map(fn => fn.proname).sort(),
    ['core_signal_fault_market', 'import_market_batch', 'list_market_batches', 'market_batches_append_only', 'read_market_item']);
  for (const fn of market) assert.doesNotMatch(fn.prosrc, /\b(flow|wallet_trace)_\w+/, fn.proname);
  for (const fn of functions.filter(item => /^(flow|wallet_trace)_/.test(item.proname))) assert.doesNotMatch(fn.prosrc, /\bmarket_\w+/, fn.proname);
  await db.close();
});

test('space: a batch is measured in «Рынок: партии»; the account line names the part; the size of a batch of the invented file', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const { upload } = await route(db);
  const space = async () => Object.fromEntries((await rows(db, 'select part, bytes, cap, added_30d from public.core_space()')).map(row => [row.part, row]));
  const empty = await space();
  assert.equal((await upload()).status, 201);
  const first = await space();
  for (let n = 1; n <= 4; n += 1) assert.equal((await upload(exportedAgain(n))).status, 201);
  const five = await space();
  const [stored] = await rows(db, `select avg(pg_column_size(body))::bigint as column, avg(octet_length(body))::bigint as text from public.market_batches`);
  assert.equal(Number(first.market.cap), 40 * MiB);
  assert.ok(Number(first.market.added_30d) > 0 && Number(first.market.added_30d) < BYTES.length, 'the text is kept compressed');
  const perBatch = (Number(five.market.bytes) - Number(first.market.bytes)) / 4;
  console.log(`market batch of the invented file: ${BYTES.length} bytes of text, ${stored.column} bytes stored (pg_column_size); `
    + `«Рынок: партии» grew ${Number(first.market.bytes) - Number(empty.market.bytes)} bytes with the first batch and ${perBatch} a batch after it; `
    + `40 MiB hold about ${Math.floor(40 * MiB / Math.max(perBatch, Number(stored.column)))} such batches`);
  // The account line of «Сегодня» shows the part by its name.
  const { renderToStaticMarkup } = require('react-dom/server');
  const { createElement } = require('react');
  const { SpaceLine } = pure('src/core/space/SpaceLine.tsx');
  const { spaceParts } = pure('src/core/space/model.ts');
  const parts = spaceParts(Object.values(five).map(row => ({ part: row.part, bytes: Number(row.bytes), cap: Number(row.cap),
    added_30d: row.added_30d === null ? null : Number(row.added_30d) })));
  assert.ok(parts.some(part => part.part === 'market'));
  const html = renderToStaticMarkup(createElement(SpaceLine, { space: { measuredAt: new Date().toISOString(), parts }, lang: 'ru' }));
  assert.match(html, /Рынок: партии/);
  assert.match(renderToStaticMarkup(createElement(SpaceLine, { space: { measuredAt: new Date().toISOString(), parts }, lang: 'en' })), /Market: batches/);
  await db.close();
});

test('archive dry run and backup: a batch whose situation lies in a case stays, with its journal rows; a stored batch restores as it was', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const { upload } = await route(db);
  const kept = (await upload()).body.batch;
  const loose = (await upload(headerOnly(1))).body.batch;
  // A task of the kept batch opens a case: its situations now lie in a case.
  const task = await one(db, `select t.id from public.core_tasks t order by t.origin_ref limit 1`);
  const document = { title: 'Ситуации рынка', notes: '', addresses: [], positions: {}, snapshots: [] };
  assert.equal(await one(db, 'select public.task_open_case($1, $2, 0, $3, $4::jsonb)', [OWNER, task, crypto.randomUUID(), JSON.stringify(document)]), 'saved');
  await db.exec('reset role');
  const script = fs.readFileSync(path.join(root, 'scripts/recovery/archive.sql'), 'utf8');
  const queries = Object.fromEntries(script.split(/^-- name: /m).slice(1).map(part => [part.slice(0, part.indexOf('\n')).trim(), part.slice(part.indexOf('\n') + 1)]));
  const movable = await rows(db, queries.market);
  assert.deepEqual(movable.map(row => [row.owner_id, row.batch_id, Number(row.items)]), [[OWNER, loose, 0]]);
  // The journal start that could follow ends before the first row about the batch that stays (its `market.import`).
  const first = Number(await one(db, `select min(seq) from public.core_audit_log where owner_id = $1 and object_kind = 'batch' and object_id = $2`, [OWNER, kept]));
  const [journal] = await rows(db, queries.journal);
  assert.equal(Number(journal.through_seq), first - 1);
  // cases.py keeps the batches in the weekly copy, before the signals that point at them; a row goes back as it was.
  const cases = fs.readFileSync(path.join(root, 'scripts/recovery/cases.py'), 'utf8');
  const tables = [...cases.slice(cases.indexOf('TABLES = ('), cases.indexOf(')\n', cases.indexOf('TABLES = ('))).matchAll(/"(\w+)"/g)].map(match => match[1]);
  assert.ok(tables.indexOf('market_batches') > tables.indexOf('core_budget') && tables.indexOf('market_batches') < tables.indexOf('core_signals'), tables.join(' '));
  assert.equal(tables.at(-1), 'core_audit_log');
  // A backup made before MS1 has no batches: restore leaves the table empty.
  const added = [...cases.slice(cases.indexOf('ADDED = ('), cases.indexOf(')\n', cases.indexOf('ADDED = ('))).matchAll(/"(\w+)"/g)].map(match => match[1]);
  assert.deepEqual(added, ['core_budget', 'flow_defs', 'flow_versions', 'flow_runs', 'market_batches']);
  const [copy] = await rows(db, `select (to_jsonb(t))::text as line from public.market_batches t where id = $1`, [kept]);
  await db.exec(`create table public.market_restore_probe (like public.market_batches including all)`);
  await db.query(`insert into public.market_restore_probe select * from jsonb_populate_record(null::public.market_batches, $1::jsonb)`, [copy.line]);
  assert.equal(await one(db, `select (to_jsonb(t))::text from public.market_restore_probe t`), copy.line);
  await db.close();
});
