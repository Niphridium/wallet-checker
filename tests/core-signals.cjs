/* Wave C2 «Одни „Входящие“» in PGlite over the migrations in the order the owner applies them (01-core-cases.md,
   «Тесты первыми»: core tests 2, 3, 4, 5, 8, 9, 10, 18, 19, 23, 26, 29 and the import part of 14). Migration 1 adds the
   signals, the tasks and their functions next to the alerts; migration 2 copies the alerts; migration 3 removes them. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { randomUUID } = require('node:crypto');

const root = path.join(__dirname, '..');
const migrations = path.join(root, 'supabase', 'migrations');
const ADDING = '20261217030000_core_signals_tasks.sql';
const COPYING = '20261217030100_copy_alerts.sql';
const REMOVING = '20261217030200_drop_alerts.sql';
const MiB = 1024 * 1024;
const files = () => fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort();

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
async function apply(db, list) {
  for (const file of list) await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8')).catch(error => { throw new Error(`${file}: ${error.message}`); });
}
async function migrated(until) {
  const db = await supabase();
  await apply(db, files().filter(name => !until || name <= until));
  return db;
}
const rows = async (db, sql, args) => (await db.query(sql, args)).rows;
const one = async (db, sql, args) => Object.values((await rows(db, sql, args))[0])[0];
const user = (db, email) => one(db, 'insert into auth.users(email) values ($1) returning id', [email]);
const journal = (db, owner) => rows(db, 'select * from public.core_audit_log where owner_id = $1 order by seq', [owner]);
const count = async (db, owner) => Number(await one(db, 'select count(*) from public.core_audit_log where owner_id = $1', [owner]));
const REASON = 'The transfers came from the exchange hot wallet';

const TRON = 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm';
const BTC = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
const wallet = index => 'TGroup' + String(index).padStart(4, '0') + 'x'.repeat(24);
const STRONG = { severity: 'high', rule: { code: 'monitor.list', version: 1 }, reasons: [{ kind: 'list', code: 'OFAC_SANCTIONED' }] };
/** An envelope of contract §6 for the radar; `extra` adds or replaces fields as they are. */
function envelope({ address = TRON, net = 'tron', severity = 'medium', rule = { code: 'monitor.flag', version: 1 }, dedupe,
  reasons = [{ kind: 'flag', code: 'MIXER_EXPOSURE' }], ...extra } = {}) {
  const subject = `wallet:${net}:${address}`;
  return { v: 1, source: 'monitor', sourceRef: { kind: 'report', id: randomUUID(), sha256: 'a'.repeat(64) },
    kind: reasons.some(reason => reason.kind === 'list') ? 'wallet.listed' : 'wallet.risk_changed', rule, coRules: [], severity, dataKind: 'synthetic',
    subjects: [subject], occurredAt: null, detectedAt: '2026-12-17T00:00:00.000Z', coverage: { state: 'complete', notes: [] },
    dedupeKey: dedupe ?? `test:${randomUUID()}`, groupKey: subject, facts: { level: 'medium', score: 40, reasons }, ...extra };
}
/** emit_signal with the canonical text of the envelope, as the radar's SQL sends it. */
const emit = (db, owner, body) => one(db, 'select public.emit_signal($1, ($2::jsonb)::text)', [owner, JSON.stringify(body)]);
const task = async (db, id) => (await rows(db, 'select * from public.core_tasks where id = $1', [id]))[0];
const transition = (db, owner, id, rev, action, detail = {}) =>
  one(db, 'select public.task_transition($1, $2, $3, $4, $5::jsonb)', [owner, id, rev, action, JSON.stringify(detail)]);

/** Replaces the caps for one test, the way PT-13 does it on the real database; returns the restore. */
async function substituteCaps(db, caps) {
  const original = await one(db, `select pg_get_functiondef('public.core_space_caps()'::regprocedure)`);
  const values = Object.entries(caps).map(([part, bytes]) => `('${part}', ${BigInt(bytes)}::bigint)`).join(', ');
  await db.exec(`create or replace function public.core_space_caps() returns table(part text, cap bigint)
    language sql stable set search_path = '' as $$ values ${values} $$;`);
  return () => db.exec(original);
}
const CAPS = { database: 400 * MiB, reserve: 450 * MiB, guest_copies: 60 * MiB, cases: 100 * MiB, cases_day: 20 * MiB, audit: 20 * MiB,
  signals: 30 * MiB, other: 60 * MiB };

const FUNCTIONS = ['core_signals_append_only', 'core_signal_fault', 'core_task_title', 'core_signal_allowance', 'core_cap_notice', 'emit_signal',
  'open_todo', 'task_transition', 'task_comment', 'task_link_case', 'task_open_case', 'core_inbox_badge', 'list_core_tasks', 'read_core_task',
  'read_case_tasks', 'core_notice', 'core_space_notices', 'core_monitor_change', 'finish_wallet_monitor_scheduled'];

test('core 2 (C2): the tables are closed to the browser, every function to anon and authenticated; owner B with A\'s ids gets and changes nothing', { timeout: 300_000 }, async () => {
  const db = await migrated();
  for (const table of ['core_tasks', 'core_signals']) {
    assert.equal(await one(db, 'select relrowsecurity from pg_class where oid = $1::regclass', [`public.${table}`]), true, table);
    assert.deepEqual(await rows(db, `select grantee, privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and table_name = $1 and grantee in ('anon', 'authenticated', 'PUBLIC')`, [table]), [], table);
  }
  assert.deepEqual((await rows(db, `select privilege_type from information_schema.role_table_grants
    where table_schema = 'public' and table_name = 'core_signals' and grantee = 'service_role' order by 1`)).map(row => row.privilege_type), ['INSERT', 'SELECT']);
  const functions = await rows(db, `select p.proname, p.oid::regprocedure::text as signature, p.prosecdef,
      has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as authenticated
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1)`, [FUNCTIONS]);
  assert.deepEqual([...new Set(functions.map(row => row.proname))].sort(), [...FUNCTIONS].sort());
  for (const row of functions) {
    assert.equal(row.prosecdef, false, `${row.signature} is not SECURITY DEFINER`);
    assert.equal(row.anon || row.authenticated, false, `${row.signature} is closed to the browser`);
  }
  const a = await user(db, 'a@fixture.invalid'), b = await user(db, 'b@fixture.invalid');
  await db.exec('set role service_role');
  const opened = await emit(db, a, envelope({ dedupe: 'shared:key:1' }));
  const caseId = randomUUID();
  assert.equal(await one(db, `select public.commit_wallet_case($1, 'owner', $2, 0, '{"title":"A"}'::jsonb)`, [a, caseId]), 1);
  const before = await count(db, a);
  assert.equal(await transition(db, b, opened.task_id, 0, 'start'), 'not_found');
  assert.equal(await transition(db, b, opened.task_id, 0, 'close', { disposition: 'explained', reason: REASON }), 'not_found');
  assert.equal(await one(db, 'select public.task_comment($1, $2, $3)', [b, opened.task_id, 'from B']), 'not_found');
  assert.equal(await one(db, 'select public.task_link_case($1, $2, 0, $3)', [b, opened.task_id, caseId]), 'not_found');
  assert.equal(await one(db, `select public.task_open_case($1, $2, 0, $3, '{"title":"B"}'::jsonb)`, [b, opened.task_id, randomUUID()]), 'not_found');
  assert.equal(await one(db, 'select public.read_core_task($1, $2)', [b, opened.task_id]), null);
  assert.deepEqual(await one(db, 'select public.read_case_tasks($1, $2)', [b, caseId]), []);
  assert.deepEqual((await one(db, 'select public.list_core_tasks($1, null, null, null, null, null, null, null, 30)', [b])).rows, []);
  assert.deepEqual(await one(db, 'select public.open_todo($1, $2, null, $3)', [b, 'Look at it', caseId]), { result: 'not_found' });
  // The same key in B's namespace is B's own signal and task.
  const other = await emit(db, b, envelope({ dedupe: 'shared:key:1' }));
  assert.equal(other.result, 'stored');
  assert.notEqual(other.task_id, opened.task_id);
  assert.deepEqual(await one(db, `select public.core_signal_allowance($1, 'monitor')`, [b]), { high: 10, shared: 39 });
  assert.equal(await count(db, a), before, 'nothing of A was written');
  assert.deepEqual([(await task(db, opened.task_id)).state, (await task(db, opened.task_id)).rev], ['open', 0]);
  assert.equal(await one(db, 'select public.task_link_case($1, $2, 0, $3)', [a, opened.task_id, caseId]), 'saved');
  assert.equal((await one(db, 'select public.read_case_tasks($1, $2)', [a, caseId])).length, 1);
  assert.deepEqual(await one(db, 'select public.read_case_tasks($1, $2)', [b, caseId]), [], 'B reads no task of A\'s case');
  await db.close();
});

test('core 3 (C2): update, delete and truncate of core_signals are refused to the server role and to the table owner', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const { signal_id: id } = await emit(db, owner, envelope());
  for (const sql of [`update public.core_signals set body = body where id = '${id}'`, `delete from public.core_signals where id = '${id}'`,
    'truncate public.core_signals']) {
    await assert.rejects(db.exec(sql), /permission denied/, sql);
  }
  await db.exec('reset role');
  for (const sql of [`update public.core_signals set severity = 'low' where id = '${id}'`, `delete from public.core_signals where id = '${id}'`,
    'truncate public.core_signals']) {
    await assert.rejects(db.exec(sql), { code: 'WC403' }, sql);
  }
  assert.equal(Number(await one(db, 'select count(*) from public.core_signals')), 1);
  await db.close();
});

test('core 4: a signal whose sum is not the sum of its body is not inserted', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const stored = await emit(db, owner, envelope());
  const [row] = await rows(db, 'select * from public.core_signals where id = $1', [stored.signal_id]);
  assert.equal(row.sha256, await one(db, 'select public.core_sha256($1)', [row.body]));
  await db.exec('reset role');
  await assert.rejects(rows(db, `insert into public.core_signals (owner_id, body, sha256, source, kind, severity, data_kind, rule_code, dedupe_key,
      group_key, subject_keys, detected_at, task_id) select owner_id, body, $2, source, kind, severity, data_kind, rule_code, 'forged:' || dedupe_key,
      group_key, subject_keys, detected_at, task_id from public.core_signals where id = $1`, [stored.signal_id, 'b'.repeat(64)]), /check constraint/);
  assert.equal(Number(await one(db, 'select count(*) from public.core_signals')), 1);
  await db.close();
});

test('core 5 and 18 (C2): each task function writes one journal row, emit_signal one on opening and none on joining; a refusal, a stale rev or a repeat writes none', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const step = async (run, added) => {
    const before = await count(db, owner);
    const result = await run();
    assert.equal(await count(db, owner), before + added);
    return result;
  };
  const first = await step(() => emit(db, owner, envelope({ dedupe: 'five:first' })), 1);
  assert.equal(first.result, 'stored');
  assert.equal((await step(() => emit(db, owner, envelope({ dedupe: 'five:second' })), 0)).task_id, first.task_id, 'joins the open task');
  assert.deepEqual(await step(() => emit(db, owner, envelope({ dedupe: 'five:first' })), 0),
    { result: 'duplicate', signal_id: first.signal_id, task_id: first.task_id });
  const id = first.task_id;
  assert.equal(await step(() => transition(db, owner, id, 0, 'start'), 1), 'saved');
  // Core test 18: a stale revision changes nothing.
  const stale = await task(db, id);
  assert.equal(await step(() => transition(db, owner, id, 0, 'release'), 0), 'conflict');
  assert.deepEqual(await task(db, id), stale);
  assert.equal(await step(() => transition(db, owner, id, 1, 'release'), 1), 'saved');
  assert.equal(await step(() => transition(db, owner, id, 2, 'priority', { priority: 'high' }), 1), 'saved');
  assert.equal(await step(() => transition(db, owner, id, 3, 'due', { dueAt: new Date(Date.now() + 3 * 86_400_000).toISOString() }), 1), 'saved');
  assert.equal(await step(() => transition(db, owner, id, 4, 'close', { disposition: 'suspicion', reason: REASON }), 0), 'needs_case');
  assert.equal(await step(() => transition(db, owner, id, 4, 'close', { disposition: 'explained', reason: 'short' }), 0), 'invalid_reason');
  assert.equal(await step(() => transition(db, owner, id, 4, 'close', { disposition: 'policy_no_action', reason: REASON }), 0), 'invalid_disposition');
  assert.equal(await step(() => transition(db, owner, id, 4, 'acknowledge'), 0), 'invalid_transition');
  assert.equal(await step(() => transition(db, owner, id, 4, 'close', { disposition: 'explained', reason: REASON }), 1), 'saved');
  assert.equal(await step(() => transition(db, owner, id, 5, 'close', { disposition: 'explained', reason: REASON }), 0), 'invalid_transition');
  assert.equal(await step(() => transition(db, owner, id, 5, 'reopen', { reason: REASON }), 1), 'saved');
  assert.equal(await step(() => one(db, 'select public.task_comment($1, $2, $3)', [owner, id, 'Asked the exchange']), 1), 'saved');
  assert.equal(await step(() => one(db, 'select public.task_comment($1, $2, $3)', [owner, id, '   ']), 0), 'invalid_comment');
  const todo = await step(() => one(db, 'select public.open_todo($1, $2, null, null)', [owner, 'Call the exchange']), 1);
  assert.equal(todo.result, 'saved');
  assert.deepEqual(await step(() => one(db, 'select public.open_todo($1, $2, null, null)', [owner, '']), 0), { result: 'invalid_title' });
  const linked = randomUUID();
  assert.equal(await one(db, `select public.commit_wallet_case($1, 'owner', $2, 0, '{"title":"Linked"}'::jsonb)`, [owner, linked]), 1);
  assert.equal(await step(() => one(db, 'select public.task_link_case($1, $2, 0, $3)', [owner, todo.task_id, linked]), 1), 'saved');
  assert.deepEqual((await one(db, 'select public.read_case_tasks($1, $2)', [owner, linked])).map(row => [row.kind, row.title, row.state, row.reason]),
    [['todo', 'Call the exchange', 'open', null]]);
  // Opening a case from a task is two changes: the first version of the case and the task that works in it.
  const second = await emit(db, owner, envelope({ address: BTC, net: 'btc' }));
  const opened = randomUUID();
  const open = () => one(db, `select public.task_open_case($1, $2, 0, $3, '{"title":"From the task"}'::jsonb)`, [owner, second.task_id, opened]);
  assert.equal(await step(open, 2), 'saved');
  assert.equal(await step(open, 0), 'saved', 'a repeat finds the case and writes none');
  assert.deepEqual([(await task(db, second.task_id)).state, (await task(db, second.task_id)).case_id], ['in_work', opened]);
  // Notices: one a day; acknowledging writes one row.
  const notice = await step(() => one(db, `select public.core_notice($1, 'factor_changed')`, [owner]), 1);
  assert.equal(await step(() => one(db, `select public.core_notice($1, 'factor_changed')`, [owner]), 0), null);
  assert.equal(await step(() => transition(db, owner, notice, 0, 'start'), 0), 'invalid_transition');
  assert.equal(await step(() => transition(db, owner, notice, 0, 'acknowledge'), 1), 'saved');
  const lines = await journal(db, owner);
  assert.deepEqual(lines.map(row => `${row.actor_kind} ${row.action} ${row.object_kind}`), ['system task.open task', 'owner task.start task',
    'owner task.release task', 'owner task.priority task', 'owner task.due task', 'owner task.close task', 'owner task.reopen task',
    'owner task.comment task', 'owner task.open task', 'owner case.version case', 'owner task.attach_case task', 'system task.open task',
    'owner case.version case', 'owner task.open_case task', 'system task.open task', 'owner task.acknowledge task']);
  assert.deepEqual(JSON.parse(lines.find(row => row.action === 'task.close').detail),
    { rev: 5, from: 'open', to: 'done', disposition: 'explained', codes: 2, reason: REASON });
  assert.equal((await one(db, 'select public.verify_core_audit($1, 1)', [owner])).ok, true);
  await db.close();
});

test('core 8: one dedupe key twice is one row; 150 signals of one group are one task, the 151st opens the next', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const body = envelope({ dedupe: 'eight:same' });
  const once = await emit(db, owner, body);
  assert.deepEqual(await emit(db, owner, { ...body, detectedAt: '2026-12-17T00:00:01.000Z' }), { ...once, result: 'duplicate' });
  for (let index = 1; index < 150; index++) assert.equal((await emit(db, owner, envelope())).task_id, once.task_id);
  const [full] = await rows(db, 'select signal_count, rev from public.core_tasks where id = $1', [once.task_id]);
  assert.deepEqual(full, { signal_count: 150, rev: 0 });
  const next = await emit(db, owner, envelope());
  assert.notEqual(next.task_id, once.task_id);
  assert.equal(Number(await one(db, 'select count(*) from public.core_tasks')), 2);
  assert.equal(Number(await one(db, 'select count(*) from public.core_signals')), 151);
  assert.equal((await one(db, 'select public.read_core_task($1, $2)', [owner, once.task_id])).signals.length, 150);
  assert.equal(Number(await one(db, `select count(*) from public.core_audit_log where action = 'task.open'`)), 2);
  await db.close();
});

test('core 9: of 60 medium signals of different groups and 1 strong, 40 and 1 are saved and the notice counts 20; the allowance reads inside another transaction', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const results = [];
  for (let index = 0; index < 60; index++) results.push((await emit(db, owner, envelope({ address: wallet(index) }))).result);
  assert.deepEqual([results.filter(result => result === 'stored').length, results.filter(result => result === 'capped').length], [40, 20]);
  await db.exec('begin');
  assert.equal((await emit(db, owner, envelope({ address: wallet(99), ...STRONG }))).result, 'stored');
  assert.deepEqual(await one(db, `select public.core_signal_allowance($1, 'monitor')`, [owner]), { high: 9, shared: 0 }, 'inside the same transaction');
  await db.exec('commit');
  const [notice] = await rows(db, `select kind, source, capped_count, priority, state from public.core_tasks where kind = 'notice'`);
  assert.deepEqual(notice, { kind: 'notice', source: 'monitor', capped_count: 20, priority: 'high', state: 'open' });
  assert.equal(Number(await one(db, 'select count(*) from public.core_signals')), 41);
  assert.deepEqual((await rows(db, `select action from public.core_audit_log where action = 'signal.capped'`)).length, 1, 'a flood writes one row');
  // Parallel runs of one source take turns: the lock is taken before the allowance is read (PGlite has one connection;
  // PT-15 runs the parallel case on PostgreSQL).
  const source = await one(db, `select prosrc from pg_proc where proname = 'emit_signal'`);
  assert.ok(source.indexOf('pg_advisory_xact_lock') > 0 && source.indexOf('pg_advisory_xact_lock') < source.indexOf('core_signal_allowance'));
  await db.close();
});

test('core 26: 15 strong signals of one group and 1 strong of another: the signal of the second group is saved', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const first = [];
  for (let index = 0; index < 15; index++) first.push(await emit(db, owner, envelope({ address: wallet(1), ...STRONG })));
  assert.ok(first.every(item => item.result === 'stored' && item.task_id === first[0].task_id), 'joining an open task spends nothing');
  const other = await emit(db, owner, envelope({ address: wallet(2), ...STRONG }));
  assert.equal(other.result, 'stored');
  assert.deepEqual(await one(db, `select public.core_signal_allowance($1, 'monitor')`, [owner]), { high: 8, shared: 40 });
  const [strong] = await rows(db, 'select priority, max_severity, due_at <= now() + interval \'1 day\' as soon from public.core_tasks where id = $1', [other.task_id]);
  assert.deepEqual(strong, { priority: 'high', max_severity: 'high', soon: true });
  await db.close();
});

test('core 10: an envelope with an unknown field, a kind outside the list or personal data is refused at step 1 and writes nothing', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const good = envelope();
  const refused = [
    [{ ...good, note: 'x' }, 'unknown_field'],
    [{ ...good, sourceRef: { ...good.sourceRef, item: 'x' } }, 'sourceRef'],
    [{ ...good, facts: { ...good.facts, label: 'my label' } }, 'facts'],
    [{ ...good, facts: { ...good.facts, reasons: [{ kind: 'flag', code: 'MIXER_EXPOSURE', note: 'x' }] } }, 'facts'],
    [{ ...good, facts: { ...good.facts, reasons: [{ kind: 'personal_list', scope: 'address' }] } }, 'facts'],
    [{ ...good, kind: 'wallet.new_transfer' }, 'kind'],
    [{ ...good, kind: 'wallet.listed' }, 'kind'],
    [{ ...good, v: 2 }, 'v'],
    [{ ...good, source: 'browser' }, 'source'],
    [{ ...good, severity: 'critical' }, 'severity'],
    [{ ...good, subjects: [] }, 'subjects'],
    [{ ...good, groupKey: 'wallet:tron:Tother' }, 'groupKey'],
    [{ ...good, dedupeKey: 'short' }, 'dedupeKey'],
    [{ ...good, detectedAt: 'yesterday' }, 'detectedAt'],
    [{ ...good, coRules: Array.from({ length: 21 }, () => ({ code: 'monitor.score', version: 1 })) }, 'coRules'],
    [{ ...good, facts: { ...good.facts, reasons: [{ kind: 'list', code: 'OFAC_SANCTIONED', name: 'line\nbreak' }] }, kind: 'wallet.listed' }, 'facts'],
  ];
  for (const [body, field] of refused) await assert.rejects(emit(db, owner, body), { code: '22023', message: `emit_signal: ${field}` }, field);
  // The text must be the canonical text of the object: no repeated keys, nothing around it.
  await assert.rejects(one(db, 'select public.emit_signal($1, $2)', [owner, JSON.stringify(good)]), { message: 'emit_signal: text' });
  await assert.rejects(one(db, 'select public.emit_signal($1, $2)', [owner, '{"v": 1, "v": 1}']), { message: 'emit_signal: text' });
  await assert.rejects(one(db, 'select public.emit_signal($1, $2)', [owner, 'x'.repeat(16_385)]), { message: 'emit_signal: size' });
  assert.equal(Number(await one(db, 'select count(*) from public.core_signals')), 0);
  assert.equal(Number(await one(db, 'select count(*) from public.core_tasks')), 0);
  assert.equal(await count(db, owner), 0);
  await db.close();
});

test('core 19: invented alerts and their history become signals with the same ids, tasks and legacy rows; a difference stops the copy', { timeout: 300_000 }, async () => {
  const fixture = async () => {
    const db = await migrated(ADDING);
    const owner = await user(db, 'owner@fixture.invalid');
    const report = async (chain, address, level, score) => one(db, `insert into public.wallet_reports(owner_id, chain, address, report, digest, generated_at)
      values ($1, $2, $3, $4::jsonb, 'fixture', now()) returning id`, [owner, chain, address, JSON.stringify({ chain, address, level, score, verdict: 'risk', complete: true })]);
    const monitor = async (chain, address, current) => one(db, `insert into public.wallet_monitors(owner_id, chain, address, current_report_id)
      values ($1, $2, $3, $4) returning id`, [owner, chain, address, current]);
    const tronReport = await report('tron', TRON, 'high', 80), btcReport = await report('bitcoin', BTC, 'medium', 50);
    const tron = await monitor('tron', TRON, tronReport), btc = await monitor('bitcoin', BTC, btcReport);
    const caseId = randomUUID();
    await one(db, `select public.commit_wallet_case($1, 'owner', $2, 0, '{"title":"Alert case"}'::jsonb)`, [owner, caseId]);
    const event = async (monitorId, reportId, changes, status = 'new', linked = null, reason = null) => one(db, `insert into public.wallet_monitor_events
      (owner_id, monitor_id, report_id, changes, status, case_id, close_reason, created_at) values ($1, $2, $3, $4::jsonb, $5, $6, $7, now() - interval '1 day')
      returning id`, [owner, monitorId, reportId, JSON.stringify(changes), status, linked, reason]);
    const events = {
      listed: await event(tron, tronReport, { rise: [{ kind: 'list', code: 'OFAC_SANCTIONED' }, { kind: 'personal_list', scope: 'address' }] }),
      score: await event(tron, tronReport, { rise: [{ kind: 'score', reference: 40, score: 80 }] }),
      working: await event(btc, btcReport, { rise: [{ kind: 'flag', code: 'MIXER_EXPOSURE' }] }, 'in_progress', caseId),
      closed: await event(tron, tronReport, { rise: [{ kind: 'level', before: 'medium', after: 'high' }] }, 'closed', null, 'Known exchange'),
      personal: await event(tron, tronReport, { rise: [{ kind: 'personal_list', scope: 'counterparty' }] }),
      plain: await event(tron, tronReport, { transactions: ['f'.repeat(64)] }),
    };
    const history = async (alert, revision, from, to, hours, reason = null) => db.query(`insert into public.wallet_monitor_alert_history
      (alert_id, owner_id, revision, previous_status, status, reason, changed_at) values ($1, $2, $3, $4, $5, $6, now() - make_interval(hours => $7))`,
      [alert, owner, revision, from, to, reason, hours]);
    await history(events.closed, 1, 'new', 'in_progress', 3);
    await history(events.closed, 2, 'in_progress', 'closed', 2, 'Known exchange');
    await history(events.plain, 1, 'new', 'closed', 1, 'No rise');
    return { db, owner, events, caseId, tron };
  };
  const { db, owner, events, caseId, tron } = await fixture();
  await apply(db, [COPYING]);
  const signals = await rows(db, 'select id, task_id, kind, severity, body from public.core_signals order by received_at, id');
  assert.deepEqual(signals.map(row => row.id).sort(), [events.listed, events.score, events.working, events.closed].sort(), 'same ids, rises only');
  for (const row of signals) assert.equal(await one(db, 'select public.core_signal_fault($1::jsonb)', [row.body]), null);
  const listed = signals.find(row => row.id === events.listed);
  assert.deepEqual([listed.kind, listed.severity], ['wallet.listed', 'high']);
  assert.doesNotMatch(listed.body, /personal/, 'personal list reasons stay out (C-33)');
  const of = id => signals.find(row => row.id === id).task_id;
  assert.equal(of(events.listed), of(events.score), 'the open signals of one wallet are one task');
  const [open, working, closed] = [await task(db, of(events.listed)), await task(db, of(events.working)), await task(db, of(events.closed))];
  assert.deepEqual([open.state, open.signal_count, open.priority, open.max_severity], ['open', 2, 'high', 'high']);
  assert.deepEqual([working.state, working.case_id, working.origin_ref], ['in_work', caseId, `wallet:btc:${BTC}`]);
  assert.deepEqual([closed.state, closed.disposition], ['done', 'not_recorded']);
  const legacy = await rows(db, `select actor_kind, object_kind, object_id, detail from public.core_audit_log where action = 'legacy.alert_status' order by seq`);
  assert.deepEqual(legacy.map(row => [row.actor_kind, row.object_kind, row.object_id]),
    [['system', 'task', closed.id], ['system', 'task', closed.id], ['system', 'monitor', tron]], 'in the order of the old rows');
  const closing = legacy.map(row => JSON.parse(row.detail)).find(detail => detail.alert === events.closed && detail.to === 'closed');
  assert.deepEqual([closing.from, closing.reason, closing.person, closing.revision], ['in_progress', 'Known exchange', 'not_recorded', 2]);
  assert.equal((await one(db, 'select public.verify_core_audit($1, 1)', [owner])).ok, true);
  // The removing migration: the tables, their functions and the trigger are gone; the new functions still run.
  await apply(db, [REMOVING]);
  const left = await rows(db, `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
    and proname in ('record_wallet_monitor_alert_status', 'set_wallet_monitor_alert_status', 'open_wallet_monitor_case', 'finish_wallet_monitor',
      'finish_wallet_monitor_scheduled')`);
  assert.deepEqual(left.map(row => row.proname), ['finish_wallet_monitor_scheduled'], 'only the new 8-argument signature stays');
  assert.equal(await one(db, `select count(*)::int from pg_proc where proname = 'finish_wallet_monitor_scheduled' and pronargs = 8`), 1);
  assert.equal(await one(db, `select to_regclass('public.wallet_monitor_events')`), null);
  assert.equal(await one(db, `select to_regclass('public.wallet_monitor_alert_history')`), null);
  assert.equal(Number(await one(db, `select count(*) from pg_proc where prosecdef and pronamespace = 'public'::regnamespace`)), 0, 'no SECURITY DEFINER left in public');
  const wallets = await one(db, 'select public.list_monitored_wallets($1)', [owner]);
  assert.deepEqual(wallets.find(item => item.chain === 'bitcoin').cases, [{ id: caseId, title: 'Alert case' }]);
  const found = await rows(db, `select kind, id from public.search_wallet_workspace($1, 'address', $2, 'tron', 0)`, [owner, TRON]);
  assert.deepEqual(found.filter(row => row.kind === 'task').map(row => row.id).sort(), [open.id, closed.id].sort());
  await db.close();

  // A broken event stops the copy: nothing of it is kept.
  const broken = await fixture();
  await broken.db.query(`update public.wallet_monitor_events set changes = '{"rise":[{"kind":"flag","code":"not a code"}]}' where id = $1`, [broken.events.score]);
  await assert.rejects(apply(broken.db, [COPYING]), /copy_alerts: event .* does not make a signal: facts/);
  await broken.db.exec('rollback');
  assert.equal(Number(await one(broken.db, 'select count(*) from public.core_signals')), 0);
  assert.equal(Number(await one(broken.db, `select count(*) from public.core_audit_log where action = 'legacy.alert_status'`)), 0);
  await broken.db.close();
});

test('core 23 (C2): above the 400 MB mark a signal is not saved while closing a task, changing a case and the journal still work', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const parts = await rows(db, 'select part, cap::bigint / 1048576 as mib from public.core_space() order by part');
  assert.deepEqual(parts.map(row => [row.part, Number(row.mib)]),
    [['audit', 20], ['cases', 100], ['database', 400], ['guest_copies', 60], ['other', 60], ['signals', 30]]);
  const opened = await emit(db, owner, envelope());
  const caseId = randomUUID();
  assert.equal(await one(db, `select public.commit_wallet_case($1, 'owner', $2, 0, '{"title":"Mark"}'::jsonb)`, [owner, caseId]), 1);
  await db.exec('reset role');
  const restore = await substituteCaps(db, { ...CAPS, database: 1 });
  await db.exec('set role service_role');
  assert.deepEqual(await emit(db, owner, envelope({ address: wallet(3) })), { result: 'capped', reason: 'space' });
  assert.deepEqual(await one(db, 'select public.open_todo($1, $2, null, null)', [owner, 'Too late']), { result: 'space' });
  assert.equal(await transition(db, owner, opened.task_id, 0, 'close', { disposition: 'false_positive_data', reason: REASON }), 'saved');
  assert.equal(await one(db, `select public.transition_case($1, 'owner', $2, 0, 'close', $3::jsonb)`, [owner, caseId,
    JSON.stringify({ disposition: 'insufficient_data', reason: REASON })]), 'saved');
  assert.deepEqual((await journal(db, owner)).map(row => row.action), ['task.open', 'case.version', 'signal.capped', 'task.close', 'case.close']);
  assert.equal(Number(await one(db, 'select count(*) from public.core_signals')), 1);
  await db.exec('reset role');
  await restore();
  // The part itself: 30 MiB of signals and tasks.
  const part = await substituteCaps(db, { ...CAPS, signals: 1 });
  await db.exec('set role service_role');
  assert.equal((await emit(db, owner, envelope({ address: wallet(4) }))).result, 'capped');
  await db.exec('reset role');
  await part();
  // Parts at 80 %: the daily job opens one notice for each owner of the site, once a day.
  const full = await substituteCaps(db, { ...CAPS, other: 1 });
  await db.exec('set role service_role');
  assert.equal(await one(db, 'select public.core_space_notices()'), 1);
  assert.equal(await one(db, 'select public.core_space_notices()'), 0);
  await db.exec('reset role');
  await full();
  await db.close();
});

test('core 29: adding a radar address writes one monitor.change row, removing it one, pausing none', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const report = { chain: 'tron', address: TRON, complete: true, generatedAt: '2026-12-17T00:00:00.000Z', level: 'low', score: 0, verdict: 'clean' };
  const start = () => one(db, `select public.start_wallet_monitor($1, $2::jsonb, 'fixture', null)`, [owner, JSON.stringify(report)]);
  const changes = async () => (await journal(db, owner)).filter(row => row.action === 'monitor.change').map(row => JSON.parse(row.detail).change);
  await start();
  assert.deepEqual(await changes(), ['add']);
  const monitor = await one(db, 'select id from public.wallet_monitors where owner_id = $1', [owner]);
  await db.query('update public.wallet_monitors set active = false, check_lease_until = null where id = $1', [monitor]);
  assert.deepEqual(await changes(), ['add'], 'pausing is no change of the list');
  await db.query(`update public.wallet_monitors set active = false, next_check_at = 'infinity', check_lease_until = null where id = $1`, [monitor]);
  assert.deepEqual(await changes(), ['add', 'remove']);
  await start();
  assert.deepEqual(await changes(), ['add', 'remove', 'add']);
  const [row] = (await journal(db, owner)).filter(line => line.action === 'monitor.change');
  assert.deepEqual([row.actor_kind, row.object_kind, row.object_id, JSON.parse(row.detail)], ['owner', 'monitor', monitor, { change: 'add', chain: 'tron', address: TRON }]);
  // A restore (cases.py, as the table owner) writes the addresses and their journal as they were: the trigger adds no row.
  await db.exec('reset role');
  const rows = (await journal(db, owner)).length;
  await db.query(`insert into public.wallet_monitors (owner_id, chain, address, active) values ($1, 'bitcoin', $2, true)`, [owner, '1BoatSLRHtKNngkdXEeobR76b53LETtpyT']);
  assert.equal((await journal(db, owner)).length, rows);
  await db.close();
});

test('radar: a rise goes to emit_signal with the saved report; a capped signal keeps the baseline and is sent again; a closed case is only flagged', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  const baseline = { chain: 'tron', address: TRON, complete: true, generatedAt: '2026-12-16T00:00:00.000Z', level: 'low', score: 10, verdict: 'risk', evidence: [] };
  await db.exec('set role service_role');
  await one(db, `select public.start_wallet_monitor($1, $2::jsonb, 'base', null)`, [owner, JSON.stringify(baseline)]);
  const lease = async () => {
    const time = new Date(Date.now() + 600_000).toISOString();
    await db.query('update public.wallet_monitors set next_check_at = $2, check_lease_until = $2 where owner_id = $1', [owner, time]);
    return { time, ...(await rows(db, 'select id, current_report_id from public.wallet_monitors where owner_id = $1', [owner]))[0] };
  };
  const finish = async (current, signal) => {
    const claim = await lease();
    return one(db, `select public.finish_wallet_monitor_scheduled($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7, $8::jsonb)`, [claim.id, claim.current_report_id,
      claim.time, JSON.stringify(current), 'digest', JSON.stringify({ risk: { before: 'low', after: 'high' }, rise: [{ kind: 'list', code: 'OFAC_SANCTIONED' }] }),
      new Date(Date.now() + 86_400_000).toISOString(), JSON.stringify(signal)]);
  };
  const signal = dedupe => { const { sourceRef, ...rest } = envelope({ ...STRONG, dedupe }); void sourceRef; return rest; };
  const current = { ...baseline, generatedAt: '2026-12-17T00:00:00.000Z', level: 'high', score: 90 };
  assert.equal(await finish(current, signal('radar:first')), 1);
  const [stored] = await rows(db, 'select body, task_id from public.core_signals');
  const reportId = await one(db, 'select current_report_id from public.wallet_monitors where owner_id = $1', [owner]);
  assert.deepEqual(JSON.parse(stored.body).sourceRef, { kind: 'report', id: reportId,
    sha256: await one(db, 'select stored_sha256 from public.wallet_reports where id = $1', [reportId]) });
  // A closed case of the group: the next task is linked to it, flagged as a repeat and high; the case stays closed.
  const caseId = randomUUID();
  await one(db, `select public.task_open_case($1, $2, 0, $3, '{"title":"Radar"}'::jsonb)`, [owner, stored.task_id, caseId]);
  assert.equal(await transition(db, owner, stored.task_id, 1, 'close', { disposition: 'explained', reason: REASON }), 'saved');
  assert.equal(await one(db, `select public.transition_case($1, 'owner', $2, 0, 'close', $3::jsonb)`, [owner, caseId,
    JSON.stringify({ disposition: 'insufficient_data', reason: REASON })]), 'saved');
  // Space for signals is full: nothing of the check is kept, the notice counts it, the next run sends it again.
  await db.exec('reset role');
  const restore = await substituteCaps(db, { ...CAPS, signals: 1 });
  await db.exec('set role service_role');
  const before = await rows(db, 'select current_report_id, last_checked_at from public.wallet_monitors where owner_id = $1', [owner]);
  const reports = Number(await one(db, 'select count(*) from public.wallet_reports'));
  assert.equal(await finish({ ...current, generatedAt: '2026-12-18T00:00:00.000Z' }, signal('radar:second')), 2);
  assert.deepEqual(await rows(db, 'select current_report_id, last_checked_at from public.wallet_monitors where owner_id = $1', [owner]), before);
  assert.equal(Number(await one(db, 'select count(*) from public.wallet_reports')), reports);
  assert.equal(await one(db, `select capped_count from public.core_tasks where kind = 'notice'`), 1);
  await db.exec('reset role');
  await restore();
  await db.exec('set role service_role');
  assert.equal(await finish({ ...current, generatedAt: '2026-12-18T00:00:00.000Z' }, signal('radar:second')), 1);
  const [repeat] = await rows(db, `select case_id, repeat, priority, prior_task_id from public.core_tasks where kind = 'triage' and state = 'open'`);
  assert.deepEqual(repeat, { case_id: caseId, repeat: true, priority: 'high', prior_task_id: stored.task_id });
  assert.equal(await one(db, 'select status from public.wallet_cases where id = $1', [caseId]), 'closed', 'a signal never reopens a case');
  await db.close();
});

test('core 14 (C2): the public report, its PDF and XLSX reach neither the core nor the signals and tasks', () => {
  const entries = ['src/app/[lang]/(report)/report/[id]/page.tsx', 'src/app/[lang]/(report)/layout.tsx', 'src/app/[lang]/(report)/report/[id]/pdf/route.ts',
    'src/app/[lang]/(report)/report/[id]/xlsx/route.ts', 'src/app/api/check/route.ts'];
  const seen = new Set();
  const resolve = (from, spec) => {
    const base = spec.startsWith('@/') ? path.join(root, 'src', spec.slice(2)) : spec.startsWith('.') ? path.join(path.dirname(from), spec) : null;
    if (!base) return null;
    for (const candidate of [base, ...['.ts', '.tsx', '.js', '/index.ts', '/index.tsx'].map(ext => base + ext)]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    return null;
  };
  const visit = file => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = fs.readFileSync(file, 'utf8');
    for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) {
      const target = resolve(file, fileName);
      if (target && /\.(?:tsx?|jsx?)$/.test(target)) visit(target);
    }
  };
  for (const entry of entries) visit(path.join(root, entry));
  const reached = [...seen].map(file => path.relative(root, file));
  assert.deepEqual(reached.filter(file => /^src\/(?:core\/(?:signals|tasks)|programs\/relay)\/|inbox/.test(file)), []);
  // The route list names every route, /api/tasks too, as data for ownerRoute; it calls none of them.
  assert.deepEqual(reached.filter(file => file !== 'src/app/routes.manifest.ts'
    && /core_signals|core_tasks|emit_signal|\/api\/tasks/.test(fs.readFileSync(path.join(root, file), 'utf8'))), []);
});

test('R2: «Просмотрено» closes a task of radar signals through task_transition with the code `reviewed` and no reason; nothing else takes the code', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const a = await user(db, 'a@fixture.invalid'), b = await user(db, 'b@fixture.invalid');
  await db.exec('set role service_role');
  const { task_id: id } = await emit(db, a, envelope(STRONG));
  const before = await count(db, a);
  // Another owner, a reason, a stale revision: refused, nothing written. Every other code still needs its reason.
  assert.equal(await transition(db, b, id, 0, 'close', { disposition: 'reviewed' }), 'not_found');
  assert.equal(await transition(db, a, id, 0, 'close', { disposition: 'reviewed', reason: REASON }), 'invalid_reason');
  assert.equal(await transition(db, a, id, 1, 'close', { disposition: 'reviewed' }), 'conflict');
  assert.equal(await transition(db, a, id, 0, 'close', { disposition: 'explained' }), 'invalid_reason');
  assert.equal(await transition(db, a, id, 0, 'close', {}), 'invalid_reason');
  assert.equal(await transition(db, a, id, 0, 'close', { disposition: 'suspicion', reason: REASON }), 'needs_case');
  assert.equal(await count(db, a), before);
  assert.equal(await transition(db, a, id, 0, 'close', { disposition: 'reviewed' }), 'saved');
  const closed = await task(db, id);
  assert.deepEqual([closed.state, closed.disposition, closed.rev], ['done', 'reviewed', 1]);
  // One journal row: the code, no reason and no version of the code list, since it is no decision.
  assert.equal(await count(db, a), before + 1);
  const close = (await journal(db, a)).filter(row => row.action === 'task.close');
  assert.deepEqual(close.map(row => [row.actor_kind, JSON.parse(row.detail)]), [['owner', { rev: 1, from: 'open', to: 'done', disposition: 'reviewed' }]]);
  // Reopening takes a reason, as after any close; the journal keeps the code the task had.
  assert.equal(await transition(db, a, id, 1, 'reopen', { reason: REASON }), 'saved');
  assert.equal(JSON.parse((await journal(db, a)).at(-1).detail).previousDisposition, 'reviewed');
  // An own task and a notice are no radar task.
  const todo = await one(db, 'select public.open_todo($1, $2, null, null)', [a, 'Call the exchange']);
  assert.equal(await transition(db, a, todo.task_id, 0, 'close', { disposition: 'reviewed' }), 'invalid_disposition');
  const notice = await one(db, `select public.core_notice($1, 'factor_changed')`, [a]);
  assert.equal(await transition(db, a, notice, 0, 'close', { disposition: 'reviewed' }), 'invalid_transition');
  // The table refuses the code on any other task, whoever writes it.
  await db.exec('reset role');
  await assert.rejects(db.query(`update public.core_tasks set state = 'done', disposition = 'reviewed' where id = $1`, [todo.task_id]),
    /core_tasks_reviewed_radar/);
  assert.equal((await task(db, todo.task_id)).state, 'open');
  assert.equal((await one(db, 'select public.verify_core_audit($1, 1)', [a])).ok, true);
  await db.close();
});
