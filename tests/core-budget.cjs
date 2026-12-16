/* Wave S2, «Лимиты и место», in PGlite over every migration (00-security.md C-11, C-12, C-35, C-39; core tests 23 and 27).
   PGlite has one connection, so calls started together still run one after another here: the pool lock that keeps them
   apart on the real server is checked directly in pg_locks. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { createHash, randomBytes, randomUUID } = require('node:crypto');

const root = path.join(__dirname, '..');
const migrations = path.join(root, 'supabase', 'migrations');
const MiB = 1024 * 1024;

async function migrated() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz, created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create schema if not exists extensions; grant usage on schema public, auth to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  for (const file of fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8')).catch(error => { throw new Error(`${file}: ${error.message}`); });
  }
  return db;
}

function load(file, resolve) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(resolve, fixture, fixture.exports);
  return fixture.exports;
}

const network = n => createHash('sha256').update(`network ${n}`).digest('hex');
const TODAY = `(now() at time zone 'utc')::date`;
const reserve = async (db, pool, cost, subject = '') =>
  (await db.query('select public.reserve_budget($1, $2, $3) as r', [pool, cost, subject])).rows[0].r;
const rows = async db => (await db.query(`select pool, (day - ${TODAY}) as age, subject, cap, used, next_at::text as next_at,
  held_until::text as held_until from public.core_budget order by pool, day, subject`)).rows;
/** The statement PT-12 gives the owner: today's cap of one pool, whether or not the pool row exists yet. */
const setCap = (db, pool, cap) => db.query(`insert into public.core_budget (pool, day, cap) values ($1, ${TODAY}, $2)
  on conflict (pool, day, subject) do update set cap = excluded.cap`, [pool, cap]);
const poolRow = async (db, pool) => (await db.query(`select cap, used from public.core_budget where pool = $1 and day = ${TODAY} and subject = ''`, [pool])).rows[0];
const FUNCTIONS = ['reserve_budget', 'core_budget_sweep', 'core_source_slot', 'core_source_hold', 'core_space_caps', 'core_space', 'core_space_ok'];

test('all migrations from zero: core_budget is closed to the browser; the server role uses it; no function runs as its definer', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const grants = await db.query(`select r.role, p.privilege, has_table_privilege(r.role, 'public.core_budget', p.privilege) as granted
    from (values ('anon'), ('authenticated'), ('service_role')) r(role)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) p(privilege) order by 1, 2`);
  assert.deepEqual(grants.rows.filter(row => row.granted).map(row => `${row.role} ${row.privilege}`),
    ['service_role delete', 'service_role insert', 'service_role select', 'service_role update']);
  const functions = await db.query(`select p.proname as name, p.prosecdef as definer, has_function_privilege('anon', p.oid, 'execute') as anon,
    has_function_privilege('authenticated', p.oid, 'execute') as signed_in, has_function_privilege('service_role', p.oid, 'execute') as server
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1) order by 1`, [FUNCTIONS]);
  assert.deepEqual(functions.rows.map(row => row.name), [...FUNCTIONS].sort());
  for (const row of functions.rows) assert.deepEqual([row.name, row.definer, row.anon, row.signed_in, row.server], [row.name, false, false, false, true]);
  assert.equal((await db.query(`select relrowsecurity as rls from pg_class where oid = 'public.core_budget'::regclass`)).rows[0].rls, true);
  await db.close();
});

test('two parallel requests do not pass the limit: one pool row, taken under its lock (C-11, T-08)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec('set role service_role');
  await setCap(db, 'guest', 3);
  const answers = await Promise.all([0, 1, 2, 3, 4].map(n => reserve(db, 'guest', 1, network(n))));
  assert.equal(answers.filter(answer => answer === 'ok').length, 3);
  assert.equal(answers.filter(answer => answer === 'pool').length, 2);
  assert.deepEqual(await poolRow(db, 'guest'), { cap: 3, used: 3 });
  // The lock is taken before the pool row is read and is held until the transaction ends.
  await db.exec('begin');
  assert.equal(await reserve(db, 'owner', 1), 'ok');
  const locks = (await db.query(`select count(*)::int as n from pg_locks where locktype = 'advisory' and granted`)).rows[0].n;
  await db.exec('rollback');
  assert.ok(locks >= 1, 'reserve_budget holds an advisory lock for the rest of the transaction');
  const source = (await db.query(`select prosrc from pg_proc where proname = 'reserve_budget'`)).rows[0].prosrc;
  assert.ok(source.indexOf('pg_advisory_xact_lock') < source.indexOf('from public.core_budget'), 'the lock comes before the first read');
  await db.close();
});

test('limit 0 stops every reservation, also on the next day, and the refusal writes nothing (C-35)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec('set role service_role');
  assert.equal(await reserve(db, 'guest', 1, network(1)), 'ok');
  await setCap(db, 'guest', 0);
  const before = await rows(db);
  assert.equal(await reserve(db, 'guest', 1, network(1)), 'pool');
  assert.equal(await reserve(db, 'guest', 1, network(2)), 'pool');
  assert.deepEqual(await rows(db), before);
  await db.exec('reset role');
  await db.exec(`update public.core_budget set day = day - 1`);
  await db.exec('set role service_role');
  const yesterday = await rows(db);
  assert.equal(await reserve(db, 'guest', 1, network(3)), 'pool', 'the stop is carried to the next day');
  assert.deepEqual(await rows(db), yesterday, 'and that refusal creates no row for the new day');
  await setCap(db, 'owner', 0);
  assert.equal(await reserve(db, 'owner', 1), 'pool');
  await db.close();
});

test('a refusal adds no rows: one network has 200 units a day, the others keep checking', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec('set role service_role');
  assert.equal(await reserve(db, 'guest', 100, network(1)), 'ok');
  assert.equal(await reserve(db, 'guest', 100, network(1)), 'ok');
  const before = await rows(db);
  assert.equal(await reserve(db, 'guest', 1, network(1)), 'subject');
  assert.deepEqual(await rows(db), before);
  assert.equal(await reserve(db, 'guest', 1, network(2)), 'ok');
  assert.deepEqual(await poolRow(db, 'guest'), { cap: 2000, used: 201 });
  await db.close();
});

test('the 5 001st network of a day creates no row; the shared pool still counts it (C-11 step 5)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec(`insert into public.core_budget (pool, day, subject, used)
    select 'guest', ${TODAY}, encode(sha256(convert_to('n' || g, 'UTF8')), 'hex'), 1 from generate_series(1, 5000) g;
    insert into public.core_budget (pool, day, cap, used) values ('guest', ${TODAY}, 20000, 5000);`);
  await db.exec('set role service_role');
  const networks = async () => (await db.query(`select count(*)::int as n from public.core_budget where pool = 'guest' and subject <> ''`)).rows[0].n;
  assert.equal(await reserve(db, 'guest', 1, network('new')), 'ok');
  assert.equal(await reserve(db, 'guest', 1, network('new')), 'ok');
  assert.equal(await networks(), 5000);
  assert.equal((await db.query(`select count(*)::int as n from public.core_budget where subject = $1`, [network('new')])).rows[0].n, 0);
  assert.deepEqual(await poolRow(db, 'guest'), { cap: 20000, used: 5002 });
  await db.close();
});

test('the daily job step removes network rows older than two days and keeps the pools (C-11 step 6)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec(`insert into public.core_budget (pool, day, subject, used)
    select 'guest', ${TODAY} - age, $$${network(1)}$$, 1 from generate_series(0, 3) age;
    insert into public.core_budget (pool, day, cap, used) select 'guest', ${TODAY} - age, 2000, 1 from generate_series(0, 3) age;
    insert into public.core_budget (pool, day, next_at) values ('tron', ${TODAY} - 3, now());`);
  await db.exec('set role service_role');
  assert.equal((await db.query('select public.core_budget_sweep() as n')).rows[0].n, 2);
  const left = await rows(db);
  assert.deepEqual(left.filter(row => row.subject).map(row => row.age), [-1, 0]);
  assert.deepEqual(left.filter(row => row.pool === 'guest' && !row.subject).map(row => row.age), [-3, -2, -1, 0]);
  assert.equal(left.filter(row => row.pool === 'tron').length, 1);
  await db.close();
});

test('a pool keeps its cap from day to day; a new database starts from the defaults', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec('set role service_role');
  assert.equal(await reserve(db, 'owner', 1), 'ok');
  assert.deepEqual(await poolRow(db, 'owner'), { cap: 2000, used: 1 });
  await db.exec('reset role');
  await db.exec(`insert into public.core_budget (pool, day, cap, used) values ('guest', ${TODAY} - 1, 7, 7)`);
  await db.exec('set role service_role');
  assert.equal(await reserve(db, 'guest', 1, network(1)), 'ok');
  assert.deepEqual(await poolRow(db, 'guest'), { cap: 7, used: 1 });
  await db.close();
});

test('reserve_budget refuses arguments outside its pools; a network row holds only a hash', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec('set role service_role');
  for (const [pool, cost, subject] of [['guest', 1, '203.0.113.7'], ['guest', 1, ''], ['owner', 1, network(1)], ['trace', 1, ''],
    ['guest', 0, network(1)], ['guest', 101, network(1)], ['owner', -1, ''], ['owner', null, '']]) {
    await assert.rejects(reserve(db, pool, cost, subject), { code: '22023' }, `${pool} ${cost} ${subject}`);
  }
  await assert.rejects(db.query(`insert into public.core_budget (pool, day, subject) values ('guest', ${TODAY}, '203.0.113.7')`), /core_budget_subject_check/);
  await assert.rejects(db.query(`insert into public.core_budget (pool, day, subject) values ('owner', ${TODAY}, $1)`, [network(1)]), /core_budget_subject_check/);
  assert.equal((await db.query('select count(*)::int as n from public.core_budget')).rows[0].n, 0);
  await db.close();
});

test('TronGrid requests start one gap apart across every instance; a suspension holds them; a wait over the maximum writes nothing', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec('set role service_role');
  const slot = async (gap, max, source = 'tron') => (await db.query('select public.core_source_slot($1, $2, $3) as w', [source, gap, max])).rows[0].w;
  const hold = async (ms, source = 'tron') => (await db.query('select public.core_source_hold($1, $2) as w', [source, ms])).rows[0].w;
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 150, `${actual} ms, expected about ${expected}`);
  assert.equal(await hold(0), 0);
  assert.equal((await rows(db)).length, 0, 'reading the hold writes nothing');
  const waits = [await slot(667, 10_000), await slot(667, 10_000), await slot(340, 10_000)];
  near(waits[0], 0); near(waits[1], 667); near(waits[2], 1334);
  near(await hold(4000), 4000);
  near(await slot(340, 10_000), 4000);
  const before = await rows(db);
  assert.equal(await slot(340, 100), null);
  assert.deepEqual(await rows(db), before);
  assert.equal(before[0].used, 4, 'every granted start is counted');
  const capped = await hold(86_400_000);
  assert.ok(capped <= 300_000 && capped > 290_000, `a bad Retry-After holds ${capped} ms`);
  await assert.rejects(slot(340, 100, 'esplora'), { code: '22023' });
  await assert.rejects(hold(-1), { code: '22023' });
  // The queue continues across midnight from the newest row.
  await db.exec('reset role');
  await db.exec(`delete from public.core_budget; insert into public.core_budget (pool, day, next_at) values ('tron', ${TODAY} - 1, clock_timestamp() + interval '2 seconds')`);
  await db.exec('set role service_role');
  near(await slot(340, 10_000), 2000);
  await db.close();
});

test('two addresses of one IPv6 /64 network are one count; the salted hash stores no address (C-11 steps 3 and 4)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec('set role service_role');
  Object.assign(process.env, { SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'fixture-secret', SUPABASE_PUBLISHABLE_KEY: 'fixture-public' });
  const storage = {
    storageConfigured: () => true,
    storageClient: () => ({ rpc: async (name, args) => {
      try {
        return { data: (await db.query(`select public.${name}(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(', ')}) as r`, Object.values(args))).rows[0].r, error: null };
      } catch (error) { return { data: null, error }; }
    } }),
  };
  const budget = load('src/shared/budget/budget.ts', name => name === 'server-only' ? {} : name === '@/lib/storage/server' ? storage : require(name));
  const from = ip => new Headers({ 'x-real-ip': ip });
  assert.equal(await budget.reserveGuest(from('2001:db8:5:6::1')), null);
  assert.equal(await budget.reserveGuest(from('2001:db8:5:6:ffff:ee:dd:cc')), null);
  assert.equal(await budget.reserveGuest(from('2001:db8:5:7::1')), null);
  assert.equal(await budget.reserveGuest(from('198.51.100.7')), null);
  const networks = (await db.query(`select subject, used from public.core_budget where subject <> '' order by used desc, subject`)).rows;
  assert.deepEqual(networks.map(row => row.used), [2, 1, 1]);
  for (const row of networks) assert.match(row.subject, /^[0-9a-f]{64}$/);
  const stored = JSON.stringify(await rows(db));
  assert.ok(!/2001:db8|198\.51\.100/.test(stored), 'no address is stored');
  assert.deepEqual(await poolRow(db, 'guest'), { cap: 2000, used: 4 });
  await db.close();
});

test('the space line reads every part, and the parts fit under the 400 MB mark (C-39)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  await db.exec('set role service_role');
  const space = (await db.query('select part, bytes::bigint as bytes, cap::bigint as cap, added_30d from public.core_space() order by part')).rows;
  // C2 adds «Сигналы и задачи», 30 MiB (20261217030000_core_signals_tasks.sql); D1a «Схемы», 50 MiB (20261217040000_relay_flows.sql);
  // MS1 «Рынок: партии», 40 MiB (20261217050000_market_batches.sql).
  assert.deepEqual(space.map(row => row.part), ['audit', 'cases', 'database', 'flows', 'guest_copies', 'market', 'other', 'signals']);
  const part = name => space.find(row => row.part === name);
  assert.deepEqual(space.map(row => Number(row.cap) / MiB), [20, 100, 400, 50, 60, 40, 60, 30]);
  assert.ok(Number(part('database').bytes) > 0);
  const parts = ['audit', 'cases', 'flows', 'guest_copies', 'market', 'other', 'signals'];
  assert.ok(Number(part('database').bytes) >= parts.reduce((sum, name) => sum + Number(part(name).bytes), 0));
  assert.ok(parts.reduce((sum, name) => sum + Number(part(name).cap), 0) <= Number(part('database').cap));
  assert.equal(Number(part('cases').added_30d), 0);
  assert.equal(Number(part('signals').added_30d), 0);
  assert.equal(Number(part('market').added_30d), 0);
  assert.equal((await db.query(`select public.core_space_ok('cases') as ok`)).rows[0].ok, true);
  assert.equal((await db.query(`select public.core_space_ok('signals') as ok`)).rows[0].ok, true);
  assert.equal((await db.query(`select public.core_space_ok('market') as ok`)).rows[0].ok, true);
  await assert.rejects(db.query(`select public.core_space_ok('other')`), { code: '22023' });
  await db.close();
});

/** Replaces the caps with substituted values for one test, the way PT-13 does it on the real database; returns the restore. */
async function substituteCaps(db, caps) {
  const original = (await db.query(`select pg_get_functiondef('public.core_space_caps()'::regprocedure) as sql`)).rows[0].sql;
  const values = Object.entries(caps).map(([part, bytes]) => `('${part}', ${BigInt(bytes)}::bigint)`).join(', ');
  await db.exec(`create or replace function public.core_space_caps() returns table(part text, cap bigint)
    language sql stable set search_path = '' as $$ values ${values} $$;`);
  return () => db.exec(original);
}
// C1 adds the journal part and the 450 MiB reserve up to which journal rows are written (20261217020000_core_audit.sql);
// C2 the part of signals and tasks (20261217030000_core_signals_tasks.sql); D1a the part of schemes (20261217040000_relay_flows.sql);
// MS1 the part of market batches (20261217050000_market_batches.sql).
const CAPS = { database: 400 * MiB, reserve: 450 * MiB, guest_copies: 60 * MiB, cases: 100 * MiB, cases_day: 20 * MiB, audit: 20 * MiB,
  signals: 30 * MiB, flows: 50 * MiB, other: 60 * MiB, market: 40 * MiB };
const commit = (db, owner, id, base, document) => db.query(`select public.commit_wallet_case($1, 'owner', $2, $3, $4::jsonb) as v`, [owner, id, base, JSON.stringify(document)]);

test('core 23: above the 400 MB mark (a substituted value) a case version is refused, while the limits keep writing (T-34)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = (await db.query(`insert into auth.users(email) values ('owner@fixture.invalid') returning id`)).rows[0].id;
  const id = randomUUID();
  await db.exec('set role service_role');
  assert.equal((await commit(db, owner, id, 0, { title: 'Mark', notes: 'first' })).rows[0].v, 1);
  await db.exec('reset role');
  const restore = await substituteCaps(db, { ...CAPS, database: 1 });
  await db.exec('set role service_role');
  await assert.rejects(commit(db, owner, id, 1, { title: 'Mark', notes: 'second' }), { code: 'WC413', message: 'case_storage_limit' });
  assert.equal((await db.query('select count(*)::int as n from public.wallet_case_versions where case_id = $1', [id])).rows[0].n, 1);
  assert.equal(await reserve(db, 'owner', 1), 'ok');
  assert.equal(await reserve(db, 'guest', 1, network(1)), 'ok');
  assert.equal(typeof (await db.query(`select public.core_source_slot('tron', 340, 10000) as w`)).rows[0].w, 'number');
  await db.exec('reset role');
  await restore();
  await db.exec('set role service_role');
  assert.equal((await commit(db, owner, id, 1, { title: 'Mark', notes: 'second' })).rows[0].v, 2);
  await db.close();
});

test('core 27: cases at the limit: the package is not stored, a version that fits is, one that does not is refused; the 21st MiB of a day too', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const [a, b] = (await db.query(`insert into auth.users(email) values ('a@fixture.invalid'), ('b@fixture.invalid') returning id`)).rows.map(row => row.id);
  await db.exec('set role service_role');
  // Random text does not compress: each version stores about 3.8 MiB, five of them 19 MiB.
  const big = () => ({ title: 'Daily', notes: randomBytes(3_000_000).toString('base64') });
  const daily = randomUUID();
  for (let base = 0; base < 5; base++) assert.equal((await commit(db, b, daily, base, big())).rows[0].v, base + 1);
  const before = (await db.query('select count(*)::int as n from public.wallet_case_versions')).rows[0].n;
  await assert.rejects(commit(db, b, daily, 5, big()), { code: 'WC414', message: 'case_daily_limit' });
  assert.equal((await db.query('select count(*)::int as n from public.wallet_case_versions')).rows[0].n, before);
  // The limit is per UTC day: yesterday's versions do not count.
  await db.exec('reset role');
  await db.exec(`update public.wallet_case_versions set created_at = created_at - interval '1 day' where case_id = '${daily}'`);
  await db.exec('set role service_role');
  assert.equal((await commit(db, b, daily, 5, big())).rows[0].v, 6);

  // The part of cases almost full (a substituted cap): a small version fits, a large one and a package do not.
  const used = Number((await db.query(`select bytes from public.core_space() where part = 'cases'`)).rows[0].bytes);
  await db.exec('reset role');
  const restore = await substituteCaps(db, { ...CAPS, cases: used + MiB });
  await db.exec('set role service_role');
  const small = randomUUID();
  assert.equal((await commit(db, a, small, 0, { title: 'Small', notes: 'fits' })).rows[0].v, 1);
  const archive = randomBytes(1_500_000).toString('base64');
  // Since C1 the site stores no package (20261217020100); the trigger still holds the table owner.
  await db.exec('reset role');
  await assert.rejects(db.query(`insert into public.wallet_case_packages(case_id, version, lang, archive_base64, archive_sha256, manifest_sha256)
    values ($1, 1, 'en', $2, $3, $3)`, [small, archive, 'a'.repeat(64)]), { code: 'WC413', message: 'case_storage_limit' });
  await db.exec('set role service_role');
  assert.equal((await db.query('select count(*)::int as n from public.wallet_case_packages')).rows[0].n, 0);
  await assert.rejects(commit(db, a, small, 1, { title: 'Large', notes: randomBytes(1_500_000).toString('base64') }), { code: 'WC413', message: 'case_storage_limit' });
  assert.equal((await db.query('select count(*)::int as n from public.wallet_case_versions where case_id = $1', [small])).rows[0].n, 1);
  assert.equal(await reserve(db, 'owner', 1), 'ok', 'the limits keep writing');
  await db.exec('reset role');
  await restore();
  await db.close();
});
