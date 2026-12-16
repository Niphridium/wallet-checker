/* Wave C1 «Доказуемые дела» in PGlite over the migrations in the order the owner applies them (01-core-cases.md,
   «Тесты первыми»: core tests 1, 2, 3, 5, 6, 7, 18, 21, 22, 23, 25, the database part of 16 and the dry-run part of 28). Migration 1 adds the
   journal, the sums and the case header next to the old code; migration 2 removes the old code after the PT checks. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const root = path.join(__dirname, '..');
const migrations = path.join(root, 'supabase', 'migrations');
const ADDING = '20261217020000_core_audit.sql';
const REMOVING = '20261217020100_case_header_only.sql';
const MiB = 1024 * 1024;
const files = () => fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort();
const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');

async function supabase() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz, created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create schema if not exists extensions; grant usage on schema public, auth to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  return db;
}
async function apply(db, list) {
  for (const file of list) await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8')).catch(error => { throw new Error(`${file}: ${error.message}`); });
}
async function migrated() {
  const db = await supabase();
  await apply(db, files());
  return db;
}
const rows = async (db, sql, args) => (await db.query(sql, args)).rows;
const one = async (db, sql, args) => Object.values((await rows(db, sql, args))[0])[0];
const user = async (db, email) => one(db, `insert into auth.users(email) values ($1) returning id`, [email]);
const commit = (db, owner, id, base, document, actor = 'owner') =>
  one(db, 'select public.commit_wallet_case($1, $2, $3, $4, $5::jsonb)', [owner, actor, id, base, JSON.stringify(document)]);
const transition = (db, owner, id, rev, action, detail = {}) =>
  one(db, 'select public.transition_case($1, $2, $3, $4, $5, $6::jsonb)', [owner, 'owner', id, rev, action, JSON.stringify(detail)]);
const journal = (db, owner) => rows(db, 'select * from public.read_core_audit($1, null, null, null, null, 500) order by seq', [owner]);
const count = async (db, owner) => Number(await one(db, 'select count(*) from public.core_audit_log where owner_id = $1', [owner]));
const verify = (db, owner, from = 1) => one(db, 'select public.verify_core_audit($1, $2)', [owner, from]);
/** log_case_export after a built file: the sums of a ZIP, or of one other file (review F5). */
const FILE = { fileSha256: 'f'.repeat(64) };
const exported = (db, owner, id, version, format, lang, files = FILE) =>
  one(db, 'select public.log_case_export($1, $2, $3, $4, $5, $6::jsonb)', [owner, id, version, format, lang, JSON.stringify(files)]);
const header = async (db, id) => (await rows(db, 'select status, disposition, priority, rev, archived, closed, current_version from public.wallet_cases where id = $1', [id]))[0];
const REASON = 'Funds reached a sanctioned service in two hops';
const conclusion = { id: 'c1', text: 'The wallet is a deposit address of the service.', savedAt: '2026-12-17T00:00:00Z', savedInVersion: 1, evidenceVersion: 1, citations: [] };
/** The hash of a journal row as the offline verifier computes it (assets/verify-case.html, schema 4). */
const rowHash = (row, owner) => sha([row.prev_hash, String(row.seq), owner, row.at, row.actor_kind, row.actor_id ?? '', row.action,
  row.object_kind, row.object_id, row.detail_sha256].join('\n'));

const FUNCTIONS = ['core_sha256', 'core_audit_hash', 'core_audit_chain', 'core_audit_append_only', 'core_audit', 'core_evidence_digest',
  'commit_wallet_case', 'transition_case', 'log_case_export', 'read_core_audit', 'verify_core_audit', 'verify_evidence_digests', 'core_case_journaled'];

test('core 1: after every migration the journal and each C1 function are closed to the browser; the server role reads and appends only', { timeout: 300_000 }, async () => {
  const db = await supabase();
  await apply(db, files().filter(name => name <= ADDING));
  const tables = `select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname = 'public'`;
  assert.equal(await one(db, tables), 25, 'migration 1 adds the journal: one more table in public');
  await apply(db, [REMOVING]);
  assert.equal(await one(db, tables), 24, 'migration 2 removes wallet_case_stream_leases');
  const grants = await rows(db, `select r.role, p.privilege from (values ('anon'), ('authenticated'), ('service_role')) r(role)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) p(privilege)
    where has_table_privilege(r.role, 'public.core_audit_log', p.privilege) order by 1, 2`);
  assert.deepEqual(grants.map(row => `${row.role} ${row.privilege}`), ['service_role insert', 'service_role select']);
  assert.equal(await one(db, `select relrowsecurity from pg_class where oid = 'public.core_audit_log'::regclass`), true);
  const functions = await rows(db, `select p.proname as name, bool_or(p.prosecdef) as definer,
      bool_or(has_function_privilege('anon', p.oid, 'execute')) as anon, bool_or(has_function_privilege('authenticated', p.oid, 'execute')) as signed_in
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1) group by 1 order by 1`, [FUNCTIONS]);
  assert.deepEqual(functions.map(row => row.name), [...FUNCTIONS].sort());
  for (const row of functions) assert.deepEqual([row.name, row.definer, row.anon, row.signed_in], [row.name, false, false, false]);
  for (const name of ['commit_wallet_case', 'transition_case', 'log_case_export', 'read_core_audit', 'verify_core_audit']) {
    assert.equal(await one(db, `select bool_and(has_function_privilege('service_role', p.oid, 'execute')) from pg_proc p where p.proname = $1`, [name]), true, name);
  }
  // Summing all evidence is the backup's job on the Mac (scripts/recovery/cases.py), not the site's.
  assert.equal(await one(db, `select has_function_privilege('service_role', 'public.verify_evidence_digests(uuid)', 'execute')`), false);
  // Reports are evidence: the server role reads and adds them, and no longer rewrites or removes them (C-22).
  const reports = await rows(db, `select p.privilege from (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) p(privilege)
    where has_table_privilege('service_role', 'public.wallet_reports', p.privilege) order by 1`);
  assert.deepEqual(reports.map(row => row.privilege), ['insert', 'select']);
  // What migration 2 removed.
  assert.deepEqual(await rows(db, `select p.oid::regprocedure::text as name from pg_proc p where p.proname in ('transition_wallet_case', 'commit_wallet_case') order by 1`),
    [{ name: 'commit_wallet_case(uuid,text,uuid,integer,jsonb)' }]);
  assert.equal(await one(db, `select to_regclass('public.wallet_case_stream_leases') is null`), true);
  assert.equal(await one(db, `select attgenerated from pg_attribute where attrelid = 'public.wallet_cases'::regclass and attname = 'closed'`), 's');
  await db.close();
});

test('core 2: owner B with owner A\'s numbers reads nothing and changes nothing', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const [a, b] = [await user(db, 'a@fixture.invalid'), await user(db, 'b@fixture.invalid')];
  await db.exec('set role service_role');
  const id = randomUUID();
  assert.equal(await commit(db, a, id, 0, { title: 'A', conclusion }), 1);
  const before = JSON.stringify([await journal(db, a), await header(db, id)]);
  assert.equal(await commit(db, b, id, 1, { title: 'B' }), 0);
  assert.equal(await commit(db, b, id, 0, { title: 'B' }), 0);
  for (const action of ['close', 'reopen', 'archive', 'restore']) {
    assert.equal(await transition(db, b, id, 0, action, { disposition: 'suspicion', reason: REASON }), 'not_found', action);
  }
  assert.deepEqual(await exported(db, b, id, 1, 'zip', 'en', { manifestSha256: 'a'.repeat(64), archiveSha256: 'b'.repeat(64) }), { state: 'not_found' });
  assert.deepEqual(await rows(db, `select * from public.read_core_audit($1, 'case', $2, null, null, 50)`, [b, id.toString()]), []);
  assert.deepEqual(await verify(db, b), { ok: true, checked: 0, next: null, head: null });
  assert.equal(await count(db, b), 0);
  assert.equal(JSON.stringify([await journal(db, a), await header(db, id)]), before);
  await db.close();
});

test('core 3: update, delete and truncate of the journal are refused to the server role and to the table owner', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const id = randomUUID();
  await commit(db, owner, id, 0, { title: 'Append only' });
  for (const statement of [`update public.core_audit_log set detail = '{}'`, `delete from public.core_audit_log`, 'truncate public.core_audit_log',
    `update public.wallet_case_versions set document = '{}'`, `delete from public.wallet_case_versions`, `delete from public.wallet_reports`,
    `update public.wallet_reports set report = '{}'`, `delete from public.wallet_case_packages`]) {
    await assert.rejects(db.query(statement), { code: '42501' }, statement);
  }
  await db.exec('reset role');
  for (const statement of [`update public.core_audit_log set detail = '{}'`, `delete from public.core_audit_log`, 'truncate public.core_audit_log']) {
    await assert.rejects(db.query(statement), { code: 'WC403' }, statement);
  }
  assert.equal(await count(db, owner), 1);
  assert.equal((await verify(db, owner)).ok, true);
  await db.close();
});

test('core 5: each mutating function writes exactly one journal row; a refusal or a repeat writes none', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const id = randomUUID();
  const address = 'TFixtureAddress1' + '1'.repeat(18);
  const step = async (run, added) => {
    const before = await count(db, owner);
    await run();
    assert.equal(await count(db, owner), before + added);
  };
  await step(() => commit(db, owner, id, 0, { title: 'Five', addresses: [{ address, chain: 'tron' }] }), 1);
  await step(async () => assert.equal(await commit(db, owner, id, 0, { title: 'Again' }), 1), 0);
  await step(async () => assert.equal(await commit(db, owner, id, 5, { title: 'Stale' }), -1), 0);
  await step(() => commit(db, owner, id, 1, { title: 'Five', addresses: [{ address, chain: 'tron' }], conclusion }), 1);
  await step(async () => assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'suspicion', reason: 'short' }), 'invalid_reason'), 0);
  await step(async () => assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'policy_no_action', reason: REASON }), 'invalid_disposition'), 0);
  await step(async () => assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'explained', reason: REASON }), 'needs_evidence'), 0);
  await step(async () => assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'suspicion', reason: REASON }), 'saved'), 1);
  await step(async () => assert.equal(await transition(db, owner, id, 1, 'close', { disposition: 'suspicion', reason: REASON }), 'invalid_transition'), 0);
  await step(async () => assert.equal(await transition(db, owner, id, 1, 'archive'), 'saved'), 1);
  await step(async () => assert.equal(await transition(db, owner, id, 2, 'restore'), 'saved'), 1);
  await step(async () => assert.equal(await transition(db, owner, id, 3, 'reopen', { reason: REASON, priority: 'high' }), 'saved'), 1);
  await step(async () => assert.equal((await exported(db, owner, id, 2, 'pdf', 'ru')).state, 'ok'), 1);
  // Deep checks: stopping is the owner's act, a finished check is saved by the site's job (actor 'system').
  const first = randomUUID(), second = randomUUID();
  assert.deepEqual(await one(db, `select public.enqueue_wallet_deep_checks($1, $2, $3::jsonb)`, [owner, id, JSON.stringify([{ id: first, address }])]), { ids: [first] });
  await step(async () => assert.equal(await one(db, 'select public.stop_wallet_deep_check($1, $2, $3)', [owner, id, first]), 'stopped'), 1);
  await one(db, `select public.enqueue_wallet_deep_checks($1, $2, $3::jsonb)`, [owner, id, JSON.stringify([{ id: second, address }])]);
  const job = await one(db, 'select public.claim_wallet_deep_check($1)', [second]);
  await step(async () => assert.equal(await one(db, 'select public.finish_wallet_deep_check($1, $2, $3::jsonb, null)', [second, job.lease_id,
    JSON.stringify({ id: second, address, chain: 'tron', complete: true, generatedAt: '2026-12-17T00:00:00Z' })]), true), 1);
  const lines = await journal(db, owner);
  assert.deepEqual(lines.map(row => `${row.actor_kind} ${row.action}`), ['owner case.version', 'owner case.version', 'owner case.close',
    'owner case.archive', 'owner case.restore', 'owner case.reopen', 'owner case.export', 'owner case.version', 'system case.version']);
  assert.ok(lines.every(row => row.actor_kind === 'system' ? row.actor_id === null : row.actor_id === owner));
  // A monitor alert opens a case through the same function: one row; the second call finds the case and writes none.
  await db.exec('reset role');
  const report = await one(db, `insert into public.wallet_reports(owner_id, chain, address, report, digest, generated_at)
    values ($1, 'tron', $2, '{}'::jsonb, 'fixture', now()) returning id`, [owner, address]);
  const monitor = await one(db, `insert into public.wallet_monitors(owner_id, chain, address, current_report_id) values ($1, 'tron', $2, $3) returning id`,
    [owner, address, report]);
  const event = await one(db, `insert into public.wallet_monitor_events(owner_id, monitor_id, report_id, changes) values ($1, $2, $3, '[]'::jsonb) returning id`,
    [owner, monitor, report]);
  await db.exec('set role service_role');
  let opened;
  await step(async () => { opened = await one(db, 'select public.open_wallet_monitor_case($1, $2, $3::jsonb)', [owner, event, JSON.stringify({ title: 'Alert case' })]); }, 1);
  await step(async () => assert.equal(await one(db, 'select public.open_wallet_monitor_case($1, $2, $3::jsonb)', [owner, event, JSON.stringify({ title: 'Again' })]), opened), 0);
  assert.equal((await journal(db, owner)).at(-1).object_id, opened);
  await db.close();
});

test('core 6: the chain verifies, also by the formula of the offline verifier; a change of any field breaks it at that row', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const [owner, other] = [await user(db, 'owner@fixture.invalid'), await user(db, 'other@fixture.invalid')];
  await db.exec('set role service_role');
  const id = randomUUID();
  await commit(db, owner, id, 0, { title: 'Chain', conclusion });
  await transition(db, owner, id, 0, 'close', { disposition: 'suspicion', reason: REASON });
  await transition(db, owner, id, 1, 'reopen', { reason: REASON });
  await commit(db, owner, id, 1, { title: 'Chain', conclusion, notes: 'two' });
  await one(db, `select public.core_audit($1, 'system', 'evidence.mismatch', 'case', $2, '{"probe":true}'::jsonb)`, [owner, id]);
  await commit(db, other, randomUUID(), 0, { title: 'Other chain' });
  const lines = await journal(db, owner);
  assert.equal(lines.length, 5);
  assert.equal(lines[0].prev_hash, '0'.repeat(64));
  for (const [index, row] of lines.entries()) {
    assert.equal(row.seq, index + 1);
    assert.match(row.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.equal(row.at, new Date(row.at).toISOString());
    assert.equal(row.detail_sha256, sha(row.detail));
    assert.equal(row.hash, rowHash(row, owner), `row ${row.seq} by the verifier's formula`);
    if (index) assert.equal(row.prev_hash, lines[index - 1].hash);
  }
  const head = { seq: 5, hash: lines[4].hash };
  assert.deepEqual(await verify(db, owner), { ok: true, checked: 5, next: null, head });
  assert.deepEqual(await verify(db, owner, 4), { ok: true, checked: 2, next: null, head });
  await db.exec('reset role');
  // A superuser (in this test only) changes one field of row 3 with the triggers off: the chain breaks at row 3.
  const changes = {
    seq: '99', at: `at + interval '1 millisecond'`, owner_id: `'${other}'::uuid`, actor_kind: `'system'`,
    action: `'case.export'`, object_kind: `'evidence'`, object_id: `'${randomUUID()}'`, detail: `'{"to":"in_work"}'`,
    detail_sha256: `'${'a'.repeat(64)}'`, prev_hash: `'${'b'.repeat(64)}'`, hash: `'${'c'.repeat(64)}'`,
  };
  // An owner row names its owner as the author, so the author alone cannot change even with the triggers off (review F3).
  await db.exec('begin; set local session_replication_role = replica');
  await assert.rejects(db.query(`update public.core_audit_log set actor_id = '${other}'::uuid where owner_id = '${owner}' and seq = 3`), { code: '23514' });
  await db.exec('rollback');
  for (const [field, value] of Object.entries(changes)) {
    await db.exec('begin; set local session_replication_role = replica');
    const companion = { actor_kind: ', actor_id = null', owner_id: `, actor_id = '${other}'::uuid` }[field] ?? '';
    await db.exec(`update public.core_audit_log set ${field} = ${value}${companion} where owner_id = '${owner}' and seq = 3`);
    const result = await verify(db, owner);
    await db.exec('rollback');
    assert.equal(result.ok, false, field);
    assert.equal(result.brokenAt, 3, field);
  }
  assert.deepEqual(await verify(db, owner), { ok: true, checked: 5, next: null, head });
  await db.close();
});

test('core 7 and 18: a suspicion close is signed "approval: self" with code list 2; a stale rev writes nothing', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const id = randomUUID();
  await commit(db, owner, id, 0, { title: 'Decision' });
  assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'suspicion', reason: REASON }), 'needs_conclusion');
  assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'other_unfair_practice', reason: REASON }), 'needs_conclusion');
  await commit(db, owner, id, 1, { title: 'Decision', conclusion });
  assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'suspicion', reason: `  ${REASON}  ` }), 'saved');
  const [close] = await rows(db, `select * from public.read_core_audit($1, 'case', $2, 'case.close', null, 1)`, [owner, id]);
  assert.deepEqual(JSON.parse(close.detail), { version: 2, rev: 1, from: 'in_work', to: 'closed', disposition: 'suspicion', codes: 2, approval: 'self', reason: REASON });
  assert.deepEqual(await header(db, id), { status: 'closed', disposition: 'suspicion', priority: 'normal', rev: 1, archived: false, closed: true, current_version: 2 });
  // Stale rev on every action: 'conflict', and neither the header nor the journal changes (core test 18).
  const before = JSON.stringify([await header(db, id), await journal(db, owner)]);
  for (const action of ['close', 'reopen', 'archive', 'restore']) {
    assert.equal(await transition(db, owner, id, 0, action, { disposition: 'explained', reason: REASON }), 'conflict', action);
    assert.equal(await transition(db, owner, id, 7, action, { disposition: 'explained', reason: REASON }), 'conflict', action);
  }
  assert.equal(JSON.stringify([await header(db, id), await journal(db, owner)]), before);
  // Reopening clears the code from the header; it stays in the journal. The deadline follows the priority (1, 7, 20 days).
  assert.equal(await transition(db, owner, id, 1, 'reopen', { reason: REASON, priority: 'low' }), 'saved');
  const reopened = await rows(db, `select status, disposition, priority, round(extract(epoch from due_at - now()) / 86400) as days from public.wallet_cases where id = $1`, [id]);
  assert.deepEqual(reopened, [{ status: 'in_work', disposition: null, priority: 'low', days: '20' }]);
  const [reopen] = await rows(db, `select detail from public.read_core_audit($1, 'case', $2, 'case.reopen', null, 1)`, [owner, id]);
  assert.equal(JSON.parse(reopen.detail).previousDisposition, 'suspicion');
  assert.equal(await transition(db, owner, id, 2, 'close', { disposition: 'false_positive_data', reason: REASON }), 'saved');
  const [plain] = await rows(db, `select detail from public.read_core_audit($1, 'case', $2, 'case.close', null, 1)`, [owner, id]);
  assert.equal(JSON.parse(plain.detail).approval, undefined, 'only the two suspicion codes are approvals');
  assert.equal(await transition(db, owner, id, 3, 'reopen', { reason: REASON, dueAt: '2020-01-01T00:00:00Z' }), 'invalid_due');
  assert.equal(await transition(db, owner, id, 3, 'reopen', { reason: REASON, dueAt: '2027-02-30T00:00Z' }), 'invalid_due');
  assert.equal(await transition(db, owner, id, 3, 'reopen', { reason: REASON, priority: 'urgent' }), 'invalid_priority');
  await db.close();
});

test('core 21: migration 1 fills the sums once, keeps report bytes, and both releases keep working until migration 2', { timeout: 300_000 }, async () => {
  const db = await supabase();
  await apply(db, files().filter(name => name < ADDING));
  const [a, b] = [await user(db, 'a@fixture.invalid'), await user(db, 'b@fixture.invalid')];
  await db.exec('set role service_role');
  const open = randomUUID(), closed = randomUUID(), legacy = randomUUID();
  const old = (owner, id, base, document) => one(db, 'select public.commit_wallet_case($1, $2, $3, $4::jsonb)', [owner, id, base, JSON.stringify(document)]);
  await old(a, open, 0, { title: 'Open', notes: 'Ж ✓ "quoted"', amount: 1.50 });
  await old(a, open, 1, { title: 'Open', notes: 'second' });
  await old(a, closed, 0, { title: 'Closed' });
  assert.equal(await one(db, `select public.transition_wallet_case($1, $2, 1, 'close')`, [a, closed]), 'saved');
  await old(b, legacy, 0, { title: 'Legacy' });
  const report = { chain: 'tron', address: 'TFixture', score: 7.50, flags: ['Ж'], nested: { b: 1, a: [1, 2] } };
  await db.query(`insert into public.wallet_reports(owner_id, chain, address, report, digest, generated_at) values ($1, 'tron', 'TFixture', $2::jsonb, 'fixture-digest', now())`, [a, JSON.stringify(report)]);
  await db.exec('reset role');
  const reportBefore = await rows(db, `select report::text as text, digest from public.wallet_reports`);
  const versionsBefore = await rows(db, `select case_id, version, document::text as text from public.wallet_case_versions order by 1, 2`);

  await apply(db, [ADDING]);
  // Sums 'as_found' of the exact text; the report itself is untouched.
  assert.deepEqual(await rows(db, `select report::text as text, digest from public.wallet_reports`), reportBefore);
  assert.deepEqual(await rows(db, `select stored_sha256, sha256_basis from public.wallet_reports`), [{ stored_sha256: sha(reportBefore[0].text), sha256_basis: 'as_found' }]);
  const versions = await rows(db, `select case_id, version, document::text as text, sha256, sha256_basis from public.wallet_case_versions order by 1, 2`);
  assert.deepEqual(versions.map(({ case_id, version, text }) => ({ case_id, version, text })), versionsBefore);
  for (const row of versions) assert.deepEqual([row.sha256, row.sha256_basis], [sha(row.text), 'as_found']);
  const backfill = await rows(db, `select owner_id, actor_kind, action, detail from public.core_audit_log order by owner_id`);
  assert.deepEqual(backfill.map(row => [row.owner_id, row.actor_kind, row.action, JSON.parse(row.detail)]).sort(), [
    [a, 'system', 'evidence.backfill', { basis: 'as_found', caseVersions: 4, reports: 1 }],
    [b, 'system', 'evidence.backfill', { basis: 'as_found', caseVersions: 1, reports: 0 }],
  ].sort());
  assert.deepEqual(await header(db, closed), { status: 'closed', disposition: 'not_recorded', priority: 'normal', rev: 0, archived: false, closed: true, current_version: 2 });
  assert.equal((await header(db, open)).status, 'in_work');
  // A second fill changes nothing and writes no row; the server role may not rewrite a sum at all.
  assert.equal((await db.query(`update public.wallet_case_versions set sha256 = public.core_sha256(document::text), sha256_basis = 'as_found' where sha256 is null`)).affectedRows, 0);
  await db.exec('set role service_role');
  await assert.rejects(db.query(`update public.wallet_case_versions set sha256 = null, sha256_basis = null`), { code: '42501' });
  await assert.rejects(db.query(`update public.wallet_reports set stored_sha256 = null, sha256_basis = null`), { code: '42501' });
  await assert.rejects(db.query(`insert into public.wallet_reports(owner_id, chain, address, report, digest, generated_at, stored_sha256) values ($1, 'tron', 'TFixture', '{}'::jsonb, 'x', now(), $2)`,
    [a, 'f'.repeat(64)]), { code: 'WC409' }, 'a given sum must be the sum of the text');
  assert.equal(await count(db, a) + await count(db, b), 2);

  // After migration 1: a closed case takes no version; reopen, then a save works. The previous release still runs.
  await assert.rejects(commit(db, a, closed, 2, { title: 'Closed' }), { code: 'WC423', message: 'case_locked' });
  assert.equal(await transition(db, a, closed, 0, 'reopen', { reason: REASON }), 'saved');
  assert.equal(await commit(db, a, closed, 2, { title: 'Reopened' }), 3);
  assert.equal(await old(a, open, 2, { title: 'Open', notes: 'from the previous release' }), 3);
  assert.equal(await one(db, `select public.transition_wallet_case($1, $2, 1, 'close')`, [b, legacy]), 'saved');
  assert.deepEqual(await rows(db, `select sha256 is not null as summed from public.wallet_case_versions where case_id = $1 order by version`, [legacy]), [{ summed: true }, { summed: true }]);
  await db.exec('reset role');

  await apply(db, [REMOVING]);
  // The case the previous release closed without a status: closed now, code 'not_recorded', one 'legacy.close' row.
  assert.deepEqual(await header(db, legacy), { status: 'closed', disposition: 'not_recorded', priority: 'normal', rev: 1, archived: false, closed: true, current_version: 2 });
  const [legacyRow] = await rows(db, `select actor_kind, action, detail from public.core_audit_log where owner_id = $1 order by seq desc limit 1`, [b]);
  assert.deepEqual([legacyRow.actor_kind, legacyRow.action, JSON.parse(legacyRow.detail)],
    ['system', 'legacy.close', { source: 'previous_release', version: 2, from: 'in_work', to: 'closed' }]);
  await db.exec('set role service_role');
  await assert.rejects(commit(db, b, legacy, 2, { title: 'Legacy' }), { code: 'WC423', message: 'case_locked' });
  assert.equal(await transition(db, b, legacy, 1, 'reopen', { reason: REASON }), 'saved');
  const address = 'TFixtureAddress2' + '2'.repeat(18);
  assert.equal(await commit(db, b, legacy, 2, { title: 'Legacy', addresses: [{ address, chain: 'tron' }] }), 3);
  assert.equal((await header(db, legacy)).closed, false);
  await assert.rejects(db.query(`select public.transition_wallet_case($1, $2, 3, 'close')`, [b, legacy]), { code: '42883' });
  await assert.rejects(db.query('select public.commit_wallet_case($1, $2, 3, $3::jsonb)', [b, legacy, '{}']), { code: '42883' });
  // A closed or archived case still takes no new deep check (guard_wallet_case_collection reads the status now).
  assert.equal(await transition(db, b, legacy, 2, 'close', { disposition: 'insufficient_data', reason: REASON }), 'saved');
  await assert.rejects(db.query(`select public.enqueue_wallet_deep_checks($1, $2, $3::jsonb)`, [b, legacy, JSON.stringify([{ id: randomUUID(), address }])]),
    { code: 'WC423', message: 'case_locked' });
  for (const owner of [a, b]) assert.equal((await verify(db, owner)).ok, true);
  await db.close();
});

test('core 22: the jsonb text of a constant document, and so its sum, is constant', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  const document = '{"title": "Ж", "b": [1, 2.50, "✓", null], "a": {"z": false, "y": true}, "n": 1e2, "aa": "q\\"u\\\\o\\nte", "big": 12345678901234567890.10}';
  // jsonb orders keys by length, then bytes; numbers keep their scale; one space after ':' and ','.
  const printed = '{"a": {"y": true, "z": false}, "b": [1, 2.50, "✓", null], "n": 100, "aa": "q\\"u\\\\o\\nte", "big": 12345678901234567890.10, "title": "Ж"}';
  // The sum pinned when C1 was written (PostgreSQL 17 in PGlite); a change of the printing changes it.
  const SUM = 'b917d71b33d4daeae90f93a46365adcab18f60a11ac7c05565da38a7441e7ca1';
  assert.equal(await one(db, 'select $1::jsonb::text', [document]), printed);
  assert.equal(await one(db, 'select public.core_sha256($1::jsonb::text)', [document]), sha(printed));
  assert.equal(sha(printed), SUM);
  await db.exec('set role service_role');
  const id = randomUUID();
  await one(db, `select public.commit_wallet_case($1, 'owner', $2, 0, $3::jsonb)`, [owner, id, document]);
  assert.equal(await one(db, 'select sha256 from public.wallet_case_versions where case_id = $1', [id]), sha(printed));
  await db.close();
});

test('core 16, the database part: a version with personal list matches is refused and writes no row; the backup finds a changed text', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const id = randomUUID();
  const trap = { address: 'TTrapPersonalList', label: 'TRAP-PERSONAL-LABEL', reason: 'TRAP-PERSONAL-REASON', category: 'watch' };
  // A package carries the exact text of its version (schema 4), so personal matches must never be in one (C-33).
  await assert.rejects(commit(db, owner, id, 0, { title: 'Personal', deepChecks: [{ id: 'r', personalMatches: [trap] }] }),
    { code: 'WC422', message: 'case_personal_data' });
  assert.equal(await count(db, owner), 0);
  assert.equal(await one(db, 'select count(*)::int from public.wallet_cases where id = $1', [id]), 0);
  assert.equal(await commit(db, owner, id, 0, { title: 'Clean', deepChecks: [{ id: 'r', complete: true }] }), 1);
  await assert.rejects(commit(db, owner, id, 1, { title: 'Clean', deepChecks: [{ id: 'r', complete: true }, { id: 's', personalMatches: [] }] }),
    { code: 'WC422' });
  assert.equal(await count(db, owner), 1);
  assert.equal(JSON.stringify(await rows(db, 'select document::text as text from public.wallet_case_versions where case_id = $1', [id])).includes('TRAP'), false);
  await assert.rejects(db.query('select public.verify_evidence_digests($1)', [owner]), { code: '42501' });
  await db.exec('reset role');
  await db.query(`insert into public.wallet_reports(owner_id, chain, address, report, digest, generated_at) values ($1, 'tron', 'TFixture', '{"score": 1.50}'::jsonb, 'x', now())`, [owner]);
  assert.deepEqual(await one(db, 'select public.verify_evidence_digests($1)', [owner]), { caseVersions: 1, reports: 1, mismatches: [] });
  // A superuser (in this test only) changes the text under the sum with the triggers off: the backup check names it.
  await db.exec('begin; set local session_replication_role = replica');
  await db.query(`update public.wallet_case_versions set document = '{"title": "Changed"}' where case_id = $1`, [id]);
  await db.query(`update public.wallet_reports set report = '{"score": 1.5}' where owner_id = $1`, [owner]);
  const changed = await one(db, 'select public.verify_evidence_digests($1)', [owner]);
  const report = await one(db, 'select id from public.wallet_reports where owner_id = $1', [owner]);
  await db.exec('rollback');
  assert.deepEqual(changed, { caseVersions: 1, reports: 1, mismatches: [{ kind: 'report', id: report }, { kind: 'case_version', id, version: 1 }] });
  assert.deepEqual(await one(db, 'select public.verify_evidence_digests($1)', [randomUUID()]), { caseVersions: 0, reports: 0, mismatches: [] });
  await db.close();
});

test('core 5, the site part: no code of src names the journal table or calls core_audit; rows come only from the SQL of a change', () => {
  const found = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(?:tsx?|jsx?|[cm]js)$/.test(entry.name) && /core_audit_log|["'`]core_audit["'`]/.test(fs.readFileSync(path.join(root, file), 'utf8'))) found.push(file);
    }
  })('src');
  assert.deepEqual(found, []);
  // The site reads and checks the journal through these functions only.
  const calls = fs.readFileSync(path.join(root, 'src/core/audit/server.ts'), 'utf8').match(/rpc\("([a-z_]+)"/g);
  assert.deepEqual(calls, ['rpc("read_core_audit"', 'rpc("verify_core_audit"', 'rpc("log_case_export"']);
});

/** Replaces the caps for one test, the way PT-13 does it on the real database; returns the restore. */
async function substituteCaps(db, caps) {
  const original = await one(db, `select pg_get_functiondef('public.core_space_caps()'::regprocedure)`);
  const values = Object.entries(caps).map(([part, bytes]) => `('${part}', ${BigInt(bytes)}::bigint)`).join(', ');
  await db.exec(`create or replace function public.core_space_caps() returns table(part text, cap bigint)
    language sql stable set search_path = '' as $$ values ${values} $$;`);
  return () => db.exec(original);
}
const CAPS = { database: 400 * MiB, reserve: 450 * MiB, guest_copies: 60 * MiB, cases: 100 * MiB, cases_day: 20 * MiB, audit: 20 * MiB, flows: 50 * MiB, other: 60 * MiB };

test('core 23: above the 400 MB mark a version is refused while closing and its journal row work; above 450 MB the journal stops too', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const id = randomUUID();
  assert.equal(await commit(db, owner, id, 0, { title: 'Mark' }), 1);
  const parts = await rows(db, 'select part, cap::bigint / 1048576 as mib from public.core_space() order by part');
  assert.deepEqual(parts.map(row => [row.part, Number(row.mib)]), [['audit', 20], ['cases', 100], ['database', 400], ['flows', 50], ['guest_copies', 60], ['other', 60]]);
  await db.exec('reset role');
  let restore = await substituteCaps(db, { ...CAPS, database: 1 });
  await db.exec('set role service_role');
  await assert.rejects(commit(db, owner, id, 1, { title: 'Mark', notes: 'second' }), { code: 'WC413', message: 'case_storage_limit' });
  assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'insufficient_data', reason: REASON }), 'saved');
  assert.deepEqual((await journal(db, owner)).map(row => row.action), ['case.version', 'case.close']);
  await db.exec('reset role');
  await restore();
  restore = await substituteCaps(db, { ...CAPS, database: 1, reserve: 1 });
  await db.exec('set role service_role');
  await assert.rejects(transition(db, owner, id, 1, 'reopen', { reason: REASON }), { code: 'WC415', message: 'audit_storage_limit' });
  assert.equal((await header(db, id)).status, 'closed', 'a refused row refuses its change');
  await db.exec('reset role');
  await restore();
  await db.exec('set role service_role');
  assert.equal(await transition(db, owner, id, 1, 'reopen', { reason: REASON }), 'saved');
  await db.close();
});

test('core 25 and reviews F7, N1: 2,000 of the owner\'s rows and 2,000 of the site\'s rows a UTC day, counted apart (429); closing has its own cap of 2,500', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const [owner, other] = [await user(db, 'owner@fixture.invalid'), await user(db, 'other@fixture.invalid')];
  const address = 'TFixtureAddress3' + '3'.repeat(18);
  const [id, second, third] = [randomUUID(), randomUUID(), randomUUID()];
  await db.exec('set role service_role');
  await commit(db, owner, id, 0, { title: 'Busy day', addresses: [{ address, chain: 'tron' }] });
  await commit(db, owner, second, 0, { title: 'Second case' });
  await commit(db, other, third, 0, { title: 'Busy site', addresses: [{ address, chain: 'tron' }] });
  await db.exec('reset role');
  // Today's rows written as the table owner, which the limit does not hold: the owner's own, or the site's.
  const fill = (who, actor, object, rows) => db.query(`insert into public.core_audit_log(owner_id, actor_kind, actor_id, action, object_kind, object_id, detail)
    select $1, $2, $3, $4, 'case', $5, '{}' from generate_series(1, $6::int)`,
  [who, actor, actor === 'owner' ? who : null, actor === 'owner' ? 'case.export' : 'case.version', object, rows]);
  const mismatch = (who, object) => db.query(`select public.core_audit($1, 'system', 'evidence.mismatch', 'case', $2, '{}'::jsonb)`, [who, object]);
  // A finished deep check, as the site's job saves it (actor 'system').
  const deepCheck = async (who, object) => {
    const job = randomUUID();
    assert.deepEqual(await one(db, 'select public.enqueue_wallet_deep_checks($1, $2, $3::jsonb)', [who, object, JSON.stringify([{ id: job, address }])]), { ids: [job] });
    const claimed = await one(db, 'select public.claim_wallet_deep_check($1)', [job]);
    return one(db, 'select public.finish_wallet_deep_check($1, $2, $3::jsonb, null)', [job, claimed.lease_id,
      JSON.stringify({ id: job, address, chain: 'tron', complete: true, generatedAt: '2026-12-17T00:00:00Z' })]);
  };
  await fill(owner, 'owner', id, 1997);
  await db.exec('set role service_role');
  assert.equal(await count(db, owner), 1999);
  assert.equal((await exported(db, owner, id, 1, 'json', 'en')).state, 'ok');
  await assert.rejects(exported(db, owner, id, 1, 'json', 'en'), { code: 'WC429', message: 'audit_daily_limit' });
  await assert.rejects(commit(db, owner, id, 1, { title: 'Busy day', notes: 'more' }), { code: 'WC429' });
  // The owner's full day does not stop the site's work: a mismatch row and a finished deep check are written (review N1).
  await mismatch(owner, id);
  assert.equal(await deepCheck(owner, id), true);
  assert.equal((await header(db, id)).current_version, 2);
  assert.deepEqual((await journal(db, owner)).slice(-2).map(row => `${row.actor_kind} ${row.action}`), ['system evidence.mismatch', 'system case.version']);
  assert.equal(await count(db, owner), 2002);
  // Closing a case still works on the owner's full day...
  assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'insufficient_data', reason: REASON }), 'saved');
  await assert.rejects(transition(db, owner, id, 1, 'reopen', { reason: REASON }), { code: 'WC429' });
  // ...up to its own cap of 2,500 of his rows a day, so closing is not without a limit either.
  await db.exec('reset role');
  await fill(owner, 'owner', id, 499);
  await db.exec('set role service_role');
  assert.equal(await count(db, owner), 2502);
  await assert.rejects(transition(db, owner, second, 0, 'close', { disposition: 'insufficient_data', reason: REASON }), { code: 'WC429' });
  // The reverse: a full day of the site's rows refuses the site's next row and its deep check, not the owner's work.
  await db.exec('reset role');
  await fill(other, 'system', third, 2000);
  await db.exec('set role service_role');
  await assert.rejects(mismatch(other, third), { code: 'WC429', message: 'audit_daily_limit' });
  await assert.rejects(deepCheck(other, third), { code: 'WC429' });
  assert.equal(await count(db, other), 2001);
  assert.equal((await exported(db, other, third, 1, 'json', 'en')).state, 'ok');
  assert.equal(await commit(db, other, third, 1, { title: 'Busy site', addresses: [{ address, chain: 'tron' }], notes: 'more' }), 2);
  assert.equal(await count(db, other), 2003);
  // Yesterday's rows do not count.
  await db.exec('reset role; begin; set local session_replication_role = replica');
  await db.exec(`update public.core_audit_log set at = at - interval '1 day' where owner_id = '${owner}'`);
  await db.exec('commit');
  await db.exec('set role service_role');
  assert.equal((await exported(db, owner, id, 1, 'json', 'en')).state, 'ok');
  assert.equal(await transition(db, owner, second, 0, 'close', { disposition: 'insufficient_data', reason: REASON }), 'saved');
  await db.close();
});

test('review F3: the server role cannot write an owner row naming another user, nor a case row whose object is not a case number', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const [owner, other] = [await user(db, 'owner@fixture.invalid'), await user(db, 'other@fixture.invalid')];
  await db.exec('set role service_role');
  const id = randomUUID();
  await commit(db, owner, id, 0, { title: 'Forged rows' });
  const append = (actor, actorId, objectKind, objectId) => db.query(`insert into public.core_audit_log(owner_id, actor_kind, actor_id, action, object_kind,
    object_id, detail) values ($1, $2, $3, 'case.close', $4, $5, '{"approval": "self", "disposition": "suspicion"}')`, [owner, actor, actorId, objectKind, objectId]);
  // probe-chain.cjs: «server role appends forged rows» with another user's id as the author.
  await assert.rejects(append('owner', other, 'case', id), { code: '23514' }, 'an owner row carries the owner\'s own id');
  for (const object of ['not-a-case', `${id}\n`, id.toUpperCase(), `${id} `, 'digests']) {
    await assert.rejects(append('owner', owner, 'case', object), { code: '23514' }, JSON.stringify(object));
  }
  assert.equal(await count(db, owner), 1);
  assert.equal(await count(db, other), 0);
  assert.equal((await verify(db, owner)).ok, true);
  await db.close();
});

test('review F3: a header change or a new version without a journal row about that case from the same transaction is refused (WC428)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const [id, other] = [randomUUID(), randomUUID()];
  await commit(db, owner, id, 0, { title: 'Guarded', conclusion });
  await commit(db, owner, other, 0, { title: 'Other case' });
  assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'suspicion', reason: REASON }), 'saved');
  const state = async () => JSON.stringify([await header(db, id), await journal(db, owner),
    await rows(db, 'select version from public.wallet_case_versions where case_id = $1 order by 1', [id])]);
  const before = await state();
  const refused = { code: 'WC428', message: 'case_change_unjournaled' };
  // probe-reopen.cjs: the plain UPDATE that reopened a closed case without a row, and every other header field.
  for (const change of [`status = 'in_work', disposition = null`, `priority = 'high'`, `due_at = now() + interval '1 day'`, 'archived = true']) {
    await assert.rejects(db.query(`update public.wallet_cases set ${change} where id = $1`, [id]), refused, change);
  }
  // The version number of an open case (a closed one is locked before: WC423).
  await assert.rejects(db.query('update public.wallet_cases set current_version = 2 where id = $1', [other]), refused);
  // A version inserted directly, and a case born closed.
  await assert.rejects(db.query(`insert into public.wallet_case_versions(case_id, version, document) values ($1, 2, '{"title": "Silent"}')`, [id]), refused);
  await assert.rejects(db.query(`insert into public.wallet_cases(id, owner_id, title, current_version, status, disposition)
    values ($1, $2, 'Born closed', 1, 'closed', 'suspicion')`, [randomUUID(), owner]), refused);
  assert.equal(await state(), before);
  // A row about another case in the same transaction does not cover it; a row of an earlier transaction neither.
  await db.exec('begin');
  await db.query(`update public.wallet_cases set priority = 'high' where id = $1`, [id]);
  await one(db, `select public.core_audit($1, 'system', 'evidence.mismatch', 'case', $2, '{"probe": "other"}'::jsonb)`, [owner, other]);
  await assert.rejects(db.exec('commit'), refused);
  assert.equal((await header(db, id)).priority, 'normal');
  // With a row about the case in the same transaction the change goes in: the way another wave changes the header.
  await db.exec('begin');
  await db.query(`update public.wallet_cases set priority = 'high' where id = $1`, [id]);
  await one(db, `select public.core_audit($1, 'system', 'evidence.mismatch', 'case', $2, '{"probe": "same"}'::jsonb)`, [owner, id]);
  await db.exec('commit');
  assert.equal((await header(db, id)).priority, 'high');
  await assert.rejects(db.query(`update public.wallet_cases set priority = 'low' where id = $1`, [id]), refused);
  // An update that leaves the header as it is needs no row.
  await db.query(`update public.wallet_cases set updated_at = now(), priority = priority, title = 'Renamed' where id = $1`, [id]);
  // The owner of the table (a migration, cases.py restoring a backup) is not held to it.
  await db.exec('reset role');
  await db.query(`update public.wallet_cases set priority = 'low' where id = $1`, [id]);
  await db.exec('set role service_role');
  // The site's own paths still pass: reopen, a version, a deep check saved by the job (core 5 covers each).
  assert.equal(await transition(db, owner, id, 1, 'reopen', { reason: REASON }), 'saved');
  assert.equal(await commit(db, owner, id, 1, { title: 'Guarded', conclusion, notes: 'two' }), 2);
  assert.equal((await verify(db, owner)).ok, true);
  await db.close();
});

test('review F5, the database part: the export row comes after the file and holds its sums; bad sums write nothing; packages are read only', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const id = randomUUID();
  await commit(db, owner, id, 0, { title: 'Export' });
  const [manifest, archive, file] = ['a', 'b', 'c'].map(c => c.repeat(64));
  assert.equal((await exported(db, owner, id, 1, 'zip', 'en', { manifestSha256: manifest, archiveSha256: archive })).state, 'ok');
  // The report inside the graph (wave G2) is one more format with the sum of its file.
  assert.equal((await exported(db, owner, id, 1, 'graph-pdf', 'ru', { fileSha256: file })).state, 'ok');
  assert.equal((await exported(db, owner, id, 1, 'csv', 'en', { fileSha256: file })).state, 'ok');
  const sum = await one(db, 'select sha256 from public.wallet_case_versions where case_id = $1', [id]);
  assert.deepEqual((await journal(db, owner)).filter(row => row.action === 'case.export').map(row => JSON.parse(row.detail)), [
    { version: 1, format: 'zip', lang: 'en', sha256: sum, manifestSha256: manifest, archiveSha256: archive },
    { version: 1, format: 'graph-pdf', lang: 'ru', sha256: sum, fileSha256: file },
    { version: 1, format: 'csv', lang: 'en', sha256: sum, fileSha256: file },
  ]);
  const before = await count(db, owner);
  for (const [format, files] of [['zip', { fileSha256: file }], ['pdf', { manifestSha256: manifest, archiveSha256: archive }],
    ['zip', { manifestSha256: manifest }], ['pdf', { fileSha256: file.toUpperCase() }], ['pdf', { fileSha256: file, note: 'x' }],
    ['pdf', { fileSha256: 7 }], ['pdf', null], ['pdf', []], ['docx', { fileSha256: file }], ['zip', { manifestSha256: manifest, archiveSha256: `${archive}0` }]]) {
    await assert.rejects(exported(db, owner, id, 1, format, 'en', files), { code: '22023' }, JSON.stringify([format, files]));
  }
  await assert.rejects(exported(db, owner, id, 1, 'pdf', 'de'), { code: '22023' });
  assert.equal(await count(db, owner), before);
  // A text that no longer gives its stored sum: one 'evidence.mismatch' row instead of the export row.
  await db.exec('reset role; begin; set local session_replication_role = replica');
  await db.query(`update public.wallet_case_versions set document = '{"title": "Changed"}' where case_id = $1`, [id]);
  await db.exec('set local session_replication_role = origin; set role service_role');
  const mismatch = await exported(db, owner, id, 1, 'pdf', 'en');
  const [row] = await rows(db, `select action, detail from public.read_core_audit($1, 'case', $2, null, null, 1)`, [owner, id]);
  await db.exec('rollback');
  await db.exec('set role service_role');
  assert.deepEqual([mismatch.state, row.action, JSON.parse(row.detail).computed !== sum], ['mismatch', 'evidence.mismatch', true]);
  // Issued ZIP files are no longer stored: the server role reads the old ones and adds none (they stay in the backup).
  const packages = await rows(db, `select p.privilege from (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) p(privilege)
    where has_table_privilege('service_role', 'public.wallet_case_packages', p.privilege) order by 1`);
  assert.deepEqual(packages.map(item => item.privilege), ['select']);
  await db.close();
});

test('review F6 and F8: a sum basis given by the server role is \'insert\'; a reason with control characters is refused and writes nothing', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const id = randomUUID();
  await commit(db, owner, id, 0, { title: 'Basis' });
  const report = basis => db.query(`insert into public.wallet_reports(owner_id, chain, address, report, digest, generated_at, sha256_basis)
    values ($1, 'tron', 'TFixture', '{}'::jsonb, $2, now(), $3) returning sha256_basis`, [owner, randomUUID(), basis]);
  // probe-chain.cjs: a new report and a direct version insert were both stored as 'as_found'.
  assert.equal((await report('as_found')).rows[0].sha256_basis, 'insert');
  await db.exec('begin');
  await db.query(`insert into public.wallet_case_versions(case_id, version, document, sha256_basis) values ($1, 2, '{"title": "As found?"}', 'as_found')`, [id]);
  await db.query(`update public.wallet_cases set current_version = 2 where id = $1`, [id]);
  await one(db, `select public.core_audit($1, 'system', 'evidence.mismatch', 'case', $2, '{"probe": "basis"}'::jsonb)`, [owner, id]);
  await db.exec('commit');
  assert.equal(await one(db, 'select sha256_basis from public.wallet_case_versions where case_id = $1 and version = 2', [id]), 'insert');
  // The owner of the table (cases.py restoring a backup) keeps the basis it gives.
  await db.exec('reset role');
  assert.equal((await report('as_found')).rows[0].sha256_basis, 'as_found');
  await db.exec('set role service_role');
  // probe-chain.cjs: «close with 2000-char control reason» ended in 23514 (503) instead of a refusal.
  const before = await count(db, owner);
  for (const reason of [`${REASON}\u0001`, 'a\u0007'.repeat(1000), REASON.replace(' ', '\t'), `${REASON}\u0085`, `${REASON}\r\nsecond line`,
    `\u001b[31m${REASON}`, `${REASON}\u007f`, `${REASON}\u009f`]) {
    assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'insufficient_data', reason }), 'invalid_reason', JSON.stringify(reason));
  }
  assert.equal(await count(db, owner), before);
  // A line feed stays allowed.
  assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'insufficient_data', reason: `${REASON}\nThe second line of it` }), 'saved');
  await db.close();
});

test('core 28, dry run: the archive selection never lists an open case or one another case cites, and writes nothing', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const [owner, other] = [await user(db, 'owner@fixture.invalid'), await user(db, 'other@fixture.invalid')];
  await db.exec('set role service_role');
  const ids = { done: randomUUID(), open: randomUUID(), cited: randomUUID(), citing: randomUUID() };
  const shelve = async id => {
    assert.equal(await transition(db, owner, id, 0, 'close', { disposition: 'insufficient_data', reason: REASON }), 'saved');
    assert.equal(await transition(db, owner, id, 1, 'archive'), 'saved');
  };
  await commit(db, owner, ids.done, 0, { title: 'done' });
  await shelve(ids.done);
  for (const name of ['open', 'cited', 'citing']) await commit(db, owner, ids[name], 0, { title: name });
  await commit(db, owner, ids.citing, 1, { title: 'citing', importedFrom: { caseId: ids.cited, version: 1 } });
  await shelve(ids.cited);
  // A closed and archived case of another owner, which nothing cites, is listed for that owner only.
  const theirs = randomUUID();
  await commit(db, other, theirs, 0, { title: 'theirs' });
  assert.equal(await transition(db, other, theirs, 0, 'close', { disposition: 'explained', reason: REASON }), 'needs_evidence');
  assert.equal(await transition(db, other, theirs, 0, 'close', { disposition: 'false_positive_logic', reason: REASON }), 'saved');
  assert.equal(await transition(db, other, theirs, 1, 'archive'), 'saved');
  await db.exec('reset role');
  const script = fs.readFileSync(path.join(root, 'scripts/recovery/archive.sql'), 'utf8');
  const code = script.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(code, /\b(insert|update|delete|truncate|alter|drop|create|grant|revoke|copy|lock)\b/i, 'the selection only reads');
  const queries = Object.fromEntries(script.split(/^-- name: /m).slice(1).map(part => [part.slice(0, part.indexOf('\n')).trim(), part.slice(part.indexOf('\n') + 1)]));
  assert.deepEqual(Object.keys(queries).sort(), ['cases', 'journal', 'runs']);
  const before = JSON.stringify(await rows(db, 'select owner_id, seq, hash from public.core_audit_log order by 1, 2'));
  const cases = await rows(db, queries.cases);
  assert.deepEqual(cases.map(row => [row.owner_id, row.case_id]).sort(), [[owner, ids.done], [other, theirs]].sort());
  for (const row of cases) assert.ok(Number(row.versions) === 1 && Number(row.packages) === 0 && Number(row.bytes) > 0);
  // The journal start ends before the first row about a case that stays: the owner's three rows of the archived case
  // (version, close, archive); all three rows of the other owner.
  const journalRows = Object.fromEntries((await rows(db, queries.journal)).map(row => [row.owner_id, [Number(row.rows), Number(row.through_seq)]]));
  assert.deepEqual(journalRows, { [owner]: [3, 3], [other]: [3, 3] });
  assert.equal(JSON.stringify(await rows(db, 'select owner_id, seq, hash from public.core_audit_log order by 1, 2')), before);
  assert.equal((await verify(db, owner)).ok, true);
  await db.close();
});
