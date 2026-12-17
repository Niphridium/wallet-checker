/* Relay decision engine, wave D1a, in PGlite over every migration (02-decisions.md «Данные», «Состояния», «Исполнение»,
   «Тесты первыми» 7, 9, 10, 12, 14, 15, 16, 20, 24 and the database parts of 22 and 25; 00-security.md C-07, C-12,
   C-22, C-24, C-33, C-39, C-41). The site's server role calls the functions as it does on Supabase. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const root = path.join(__dirname, '..');
const migrations = path.join(root, 'supabase', 'migrations');
const MiB = 1024 * 1024;
const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const A1 = fs.readFileSync(path.join(root, 'src/programs/relay/flows/demo/a1-report-policy.json'), 'utf8');
const ADDRESS = 'TDemoSyntheticAddressForTestsXXXXX';
const LIST = 'доверенные';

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
const rows = async (db, sql, args) => (await db.query(sql, args)).rows;
const one = async (db, sql, args) => Object.values((await rows(db, sql, args))[0])[0];
const user = async (db, email) => one(db, 'insert into auth.users(email) values ($1) returning id', [email]);
/** A function of the server role, by its named arguments, as the site calls it through supabase.rpc. */
async function call(db, name, args) {
  const keys = Object.keys(args);
  const cast = value => value !== null && typeof value === 'object' && !Array.isArray(value) || Array.isArray(value) && name !== 'flow_list_contains'
    ? JSON.stringify(value) : value;
  return one(db, `select public.${name}(${keys.map((key, at) => `${key} => $${at + 1}`).join(', ')}) as value`, keys.map(key => cast(args[key])));
}
const journal = (db, owner) => rows(db, `select action, object_kind, object_id, detail::jsonb as detail from public.core_audit_log where owner_id = $1 order by seq`, [owner]);
const gates = { checkedAt: '2026-12-17T00:00:00.000Z', problems: 0, tests: ['A-1'] };

/** The owner's scheme A1 with its list, requested and approved: the live version 1. */
async function liveA1(db, owner, name = 'А1') {
  const list = (await call(db, 'wallet_named_create', { p_owner: owner, p_name: LIST, p_category: 'trusted' })).id
    ?? (await rows(db, 'select id from public.wallet_named_lists where owner_id = $1 and archived_at is null', [owner]))[0].id;
  const created = await call(db, 'flow_create', { p_owner: owner, p_name: name, p_draft: A1 });
  assert.equal(created.state, 'saved');
  const requested = await call(db, 'flow_request_release', { p_owner: owner, p_flow: created.id, p_rev: 1, p_gates: gates, p_lists: [LIST] });
  assert.equal(requested.state, 'requested');
  assert.deepEqual(await call(db, 'flow_decide', { p_owner: owner, p_flow: created.id, p_n: 1, p_decision: 'approve', p_note: null }),
    { state: 'live', n: 1, approval: 'self' });
  return { flow: created.id, list, sha256: requested.sha256 };
}
/** The text of segment 0 of a manual run as run-live writes it. */
function segment({ run = randomUUID(), flow, n = 1, versionSha, key = `manual:${randomUUID()}`, state = 'succeeded', outcome = 'no_action',
  quality = 'complete', doc = {}, extra = {} }) {
  return { run, key, text: JSON.stringify({ v: 1, run, seg: 0, key, prev: null, flow: { id: flow, n, sha256: versionSha },
    input: { report: { id: randomUUID(), chain: 'tron', address: ADDRESS }, subject: `wallet:tron:${ADDRESS}`, sha256: '0'.repeat(64) },
    at: { started: '2026-12-17T00:00:00.000Z', finished: '2026-12-17T00:00:00.010Z' }, state, outcome, quality, fault: null,
    path: ['a1', 'a6'], trace: [], rows: [], doc, fields: null, ...extra }) };
}
const commit = (db, owner, flow, body, n = 1, seg = 0) =>
  call(db, 'flow_commit_segment', { p_owner: owner, p_run: body.run, p_seg: seg, p_flow: flow, p_n: n, p_body: body.text });

const FUNCTIONS = ['flow_list', 'flow_read', 'flow_version', 'flow_create', 'flow_save_draft', 'flow_request_release', 'flow_decide',
  'flow_take_offline', 'flow_archive', 'flow_log_export', 'flow_commit_segment', 'flow_run_read', 'flow_run_list', 'flow_report',
  'flow_list_contains', 'flow_subject_history', 'flow_named_entries', 'wallet_named_live', 'wallet_named_create', 'wallet_named_insert', 'wallet_named_expire',
  'wallet_named_archive', 'flow_append_only', 'flow_versions_guard', 'flow_runs_derive'];

test('engine 16: no engine function or table is open to the browser roles; the server role reads and adds, and changes only marks', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const functions = await rows(db, `select p.proname as name, bool_or(p.prosecdef) as definer,
      bool_or(has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as browser
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1) group by 1 order by 1`, [FUNCTIONS]);
  assert.deepEqual(functions.map(row => row.name), [...FUNCTIONS].sort());
  for (const row of functions) assert.deepEqual([row.name, row.definer, row.browser], [row.name, false, false]);
  const privileges = await rows(db, `select t.name || ' ' || r.role || ' ' || p.privilege as grant
    from (values ('flow_defs'), ('flow_versions'), ('flow_runs'), ('wallet_named_lists'), ('wallet_named_entries')) t(name)
    cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) p(privilege)
    where has_table_privilege(r.role, 'public.' || t.name, p.privilege) order by 1`);
  // No right to update a whole row: the server role may write only these columns.
  assert.deepEqual(privileges.map(row => row.grant), ['flow_defs service_role insert', 'flow_defs service_role select',
    'flow_runs service_role insert', 'flow_runs service_role select', 'flow_versions service_role insert', 'flow_versions service_role select',
    'wallet_named_entries service_role insert', 'wallet_named_entries service_role select', 'wallet_named_lists service_role insert',
    'wallet_named_lists service_role select']);
  const columns = await rows(db, `select c.table_name || '.' || c.column_name as col from information_schema.column_privileges c
    where c.grantee = 'service_role' and c.privilege_type = 'UPDATE' and c.table_schema = 'public'
      and c.table_name in ('flow_defs', 'flow_versions', 'wallet_named_lists', 'wallet_named_entries') order by 1`);
  assert.deepEqual(columns.map(row => row.col), ['flow_defs.archived_at', 'flow_defs.draft', 'flow_defs.name', 'flow_defs.rev', 'flow_defs.updated_at',
    'flow_versions.approval', 'flow_versions.decided_at', 'flow_versions.note', 'flow_versions.retired_at', 'flow_versions.state',
    'wallet_named_entries.reason', 'wallet_named_entries.valid_until', 'wallet_named_lists.archived_at']);
  for (const table of ['flow_defs', 'flow_versions', 'flow_runs']) {
    assert.equal(await one(db, `select relrowsecurity from pg_class where oid = $1::regclass`, [`public.${table}`]), true, table);
  }
  // The insert without the fresh flag, which the previous release called, is gone after migration 2 (20261217070300).
  assert.deepEqual((await rows(db, `select p.oid::regprocedure::text as sig from pg_proc p where p.proname = 'wallet_named_insert'`)).map(row => row.sig),
    ['wallet_named_insert(uuid,uuid,jsonb,boolean)']);
  await db.close();
});

test('engine 16: owner B with owner A\'s numbers reads nothing and changes nothing through any engine function', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const [a, b] = [await user(db, 'a@fixture.invalid'), await user(db, 'b@fixture.invalid')];
  await db.exec('set role service_role');
  const { flow, list, sha256 } = await liveA1(db, a);
  const run = segment({ flow, versionSha: sha256 });
  assert.equal((await commit(db, a, flow, run)).state, 'saved');
  const entry = await call(db, 'wallet_named_insert', { p_owner: a, p_list: list, p_rows: [{ kind: 'wallet_address', value: ADDRESS, chain: 'tron', reason: '' }], p_fresh: true });
  assert.equal(entry, 1);
  const entryId = await one(db, 'select id from public.wallet_named_entries where list_id = $1', [list]);
  const before = JSON.stringify([await journal(db, a), await call(db, 'flow_read', { p_owner: a, p_flow: flow }),
    await call(db, 'flow_run_read', { p_owner: a, p_run: run.run, p_with_version: true }), await rows(db, 'select * from public.wallet_named_entries')]);
  assert.deepEqual(await call(db, 'flow_list', { p_owner: b }), []);
  assert.equal(await call(db, 'flow_read', { p_owner: b, p_flow: flow }), null);
  assert.equal(await call(db, 'flow_version', { p_owner: b, p_flow: flow, p_n: 1 }), null);
  assert.equal(await call(db, 'flow_version', { p_owner: b, p_flow: flow, p_n: null }), null);
  assert.deepEqual(await call(db, 'flow_save_draft', { p_owner: b, p_flow: flow, p_rev: 1, p_name: 'B', p_draft: '{}' }), { state: 'not_found' });
  assert.deepEqual(await call(db, 'flow_request_release', { p_owner: b, p_flow: flow, p_rev: 1, p_gates: gates, p_lists: [] }), { state: 'not_found' });
  for (const decision of ['approve', 'reject']) {
    assert.deepEqual(await call(db, 'flow_decide', { p_owner: b, p_flow: flow, p_n: 1, p_decision: decision, p_note: 'B' }), { state: 'not_found' });
  }
  assert.deepEqual(await call(db, 'flow_take_offline', { p_owner: b, p_flow: flow, p_reason: 'B' }), { state: 'not_found' });
  assert.deepEqual(await call(db, 'flow_archive', { p_owner: b, p_flow: flow }), { state: 'not_found' });
  assert.deepEqual(await call(db, 'flow_log_export', { p_owner: b, p_flow: flow, p_n: 1, p_files: { fileSha256: sha('file') } }),
    { state: 'not_found' });
  assert.deepEqual(await commit(db, b, flow, run), { state: 'not_found' });
  assert.deepEqual(await commit(db, b, flow, segment({ flow, versionSha: sha256 })), { state: 'not_found' });
  assert.equal(await call(db, 'flow_run_read', { p_owner: b, p_run: run.run, p_with_version: true }), null);
  assert.deepEqual(await call(db, 'flow_run_list', { p_owner: b, p_flow: null, p_before: null, p_limit: 50 }), []);
  assert.deepEqual(await call(db, 'flow_run_list', { p_owner: b, p_flow: flow, p_before: null, p_limit: 50 }), []);
  const report = await one(db, `insert into public.wallet_reports (owner_id, chain, address, report, digest, generated_at)
    values ($1, 'tron', $2, '{"score": 10}'::jsonb, 'd', now()) returning id`, [a, ADDRESS]);
  assert.equal(await call(db, 'flow_report', { p_owner: b, p_report: report }), null);
  assert.equal(await one(db, 'select public.flow_list_contains($1, $2::uuid[], $3, $4, $5)', [b, `{${list}}`, LIST, 'tron', ADDRESS]), null);
  assert.equal(await one(db, 'select public.flow_list_contains($1, null, $2, $3, $4)', [b, LIST, 'tron', ADDRESS]), null);
  assert.deepEqual(await call(db, 'flow_subject_history', { p_owner: b, p_chain: 'tron', p_address: ADDRESS }), { openCase: false, closedCases: 0 });
  assert.equal(await call(db, 'wallet_named_live', { p_owner: b, p_list: list }), false);
  assert.equal(await call(db, 'wallet_named_insert', { p_owner: b, p_list: list, p_rows: [], p_fresh: true }), -1);
  assert.equal(await call(db, 'wallet_named_expire', { p_owner: b, p_list: list, p_entry: entryId, p_fresh: true }), 'not_found');
  assert.equal(await call(db, 'wallet_named_archive', { p_owner: b, p_list: list, p_fresh: true }), 'not_found');
  await db.exec('reset role');
  await db.exec('delete from public.wallet_reports');
  await db.exec('set role service_role');
  assert.equal(JSON.stringify([await journal(db, a), await call(db, 'flow_read', { p_owner: a, p_flow: flow }),
    await call(db, 'flow_run_read', { p_owner: a, p_run: run.run, p_with_version: true }), await rows(db, 'select * from public.wallet_named_entries')]), before);
  assert.deepEqual(await journal(db, b), []);
  await db.close();
});

test('engine 9: a version\'s text never changes, a foreign sum is refused, only the allowed transitions pass', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const { flow, sha256 } = await liveA1(db, owner);
  assert.equal(sha256, sha(A1));
  for (const statement of [`update public.flow_versions set body = '{}'`, `update public.flow_versions set sha256 = '${'0'.repeat(64)}'`,
    `update public.flow_versions set lists = '{}'`, `delete from public.flow_versions`, 'truncate public.flow_versions']) {
    await assert.rejects(db.query(statement), { code: '42501' }, statement);
  }
  // The server role may write the state, but only along an allowed transition.
  for (const target of ['requested', 'rejected', 'archived']) {
    await assert.rejects(db.query(`update public.flow_versions set state = $1 where flow_id = $2`, [target, flow]), { code: 'WC409' }, target);
  }
  await assert.rejects(db.query(`insert into public.flow_versions (flow_id, n, owner_id, body, sha256, state, gates)
    values ($1, 2, $2, '{}', $3, 'requested', '{}')`, [flow, owner, sha('{ }')]), { code: '23514' });
  await db.exec('reset role');
  // Not even the table owner rewrites a text, deletes a version or skips a state.
  for (const [statement, code] of [[`update public.flow_versions set body = '{}', sha256 = '${sha('{}')}'`, 'WC403'],
    ['delete from public.flow_versions', 'WC403'], ['truncate public.flow_versions, public.flow_runs', 'WC403'],
    [`update public.flow_versions set state = 'archived'`, 'WC409']]) {
    await assert.rejects(db.query(statement), { code }, statement);
  }
  await db.exec('set role service_role');
  assert.deepEqual(await call(db, 'flow_take_offline', { p_owner: owner, p_flow: flow, p_reason: 'Пересматриваю пороги' }), { state: 'retired', n: 1 });
  // Retired never comes back: a version is brought back only by releasing its text again under a new number.
  await assert.rejects(db.query(`update public.flow_versions set state = 'live' where flow_id = $1`, [flow]), { code: 'WC409' });
  assert.deepEqual(await call(db, 'flow_decide', { p_owner: owner, p_flow: flow, p_n: 1, p_decision: 'approve', p_note: null }),
    { state: 'not_requested', current: 'retired' });
  assert.deepEqual(await call(db, 'flow_archive', { p_owner: owner, p_flow: flow }), { state: 'archived', versions: 1 });
  await assert.rejects(db.query(`update public.flow_versions set state = 'retired' where flow_id = $1`, [flow]), { code: 'WC409' });
  await db.close();
});

test('release: the draft of the given edit is frozen; a stale edit, a missing list or a second request is refused; reject needs a comment', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const created = await call(db, 'flow_create', { p_owner: owner, p_name: 'А1', p_draft: A1 });
  assert.deepEqual(await call(db, 'flow_create', { p_owner: owner, p_name: 'а1', p_draft: A1 }), { state: 'name_taken' });
  const request = rev => call(db, 'flow_request_release', { p_owner: owner, p_flow: created.id, p_rev: rev, p_gates: gates, p_lists: [LIST] });
  assert.deepEqual(await request(1), { state: 'list_missing', names: [LIST] });
  await call(db, 'wallet_named_create', { p_owner: owner, p_name: LIST, p_category: 'trusted' });
  assert.deepEqual(await call(db, 'flow_save_draft', { p_owner: owner, p_flow: created.id, p_rev: 1, p_name: 'А1', p_draft: A1 + ' ' }),
    { state: 'saved', rev: 2 });
  assert.deepEqual(await call(db, 'flow_save_draft', { p_owner: owner, p_flow: created.id, p_rev: 1, p_name: 'А1', p_draft: A1 }),
    { state: 'conflict', rev: 2 });
  assert.deepEqual(await request(1), { state: 'conflict', rev: 2 });
  const requested = await request(2);
  assert.equal(requested.state, 'requested');
  assert.equal(requested.sha256, sha(A1 + ' '));
  assert.deepEqual(await request(2), { state: 'pending' });
  await assert.rejects(call(db, 'flow_decide', { p_owner: owner, p_flow: created.id, p_n: 1, p_decision: 'reject', p_note: ' ' }), { code: '22023' });
  assert.deepEqual(await call(db, 'flow_decide', { p_owner: owner, p_flow: created.id, p_n: 1, p_decision: 'reject', p_note: 'Нет теста на неполные данные' }),
    { state: 'rejected', n: 1 });
  const again = await request(2);
  assert.deepEqual([again.state, again.n], ['requested', 2]);
  // The list was archived after the request, with the fresh code a list of a requested version takes (review F3): the
  // version is not approved.
  const list = await one(db, 'select id from public.wallet_named_lists where owner_id = $1', [owner]);
  assert.equal(await call(db, 'wallet_named_archive', { p_owner: owner, p_list: list, p_fresh: false }), 'fresh_required');
  assert.equal(await call(db, 'wallet_named_archive', { p_owner: owner, p_list: list, p_fresh: true }), 'saved');
  assert.deepEqual(await call(db, 'flow_decide', { p_owner: owner, p_flow: created.id, p_n: 2, p_decision: 'approve', p_note: null }), { state: 'list_missing' });
  assert.deepEqual((await journal(db, owner)).map(row => row.action), ['list.change', 'flow.request', 'flow.reject', 'flow.request', 'list.change']);
  const [reject] = (await journal(db, owner)).filter(row => row.action === 'flow.reject');
  assert.deepEqual(reject.detail, { n: 1, sha256: sha(A1 + ' '), note: 'Нет теста на неполные данные' });
  await db.close();
});

test('engine 19 (database): request and approve by one person give approval self; each change writes exactly one journal row', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const { flow, list, sha256 } = await liveA1(db, owner);
  const versions = (await call(db, 'flow_read', { p_owner: owner, p_flow: flow })).versions;
  assert.deepEqual(versions.map(v => [v.n, v.state, v.approval, v.intact, v.lists]), [[1, 'live', 'self', true, [list]]]);
  // The export row comes after the file is built and holds the file's sum (C-23, as log_case_export); a missing or
  // malformed sum is refused and writes no row.
  const exportOf = files => call(db, 'flow_log_export', { p_owner: owner, p_flow: flow, p_n: 1, p_files: files });
  for (const files of [null, {}, { fileSha256: 'A'.repeat(64) }, { fileSha256: sha('file'), extra: sha('file') }, { fileSha256: 7 }, [sha('file')]]) {
    await assert.rejects(exportOf(files), { code: '22023' });
  }
  assert.deepEqual(await exportOf({ fileSha256: sha('file') }), { state: 'ok', n: 1, sha256 });
  assert.deepEqual((await journal(db, owner)).map(row => [row.action, row.object_kind]),
    [['list.change', 'list'], ['flow.request', 'flow'], ['flow.approve', 'flow'], ['flow.export', 'flow']]);
  const approve = (await journal(db, owner))[2];
  assert.deepEqual(approve.detail, { n: 1, sha256, approval: 'self' });
  assert.deepEqual((await journal(db, owner))[3].detail, { n: 1, sha256, fileSha256: sha('file') });
  // A comment or reason with a control character other than the line feed, or over 6,000 bytes, is refused (C1 F8).
  for (const reason of ['Причина\u0007', 'Причина\u001b[31m', 'Я'.repeat(1999) + '\u0085', 'x'.repeat(2001), '\u{1F600}'.repeat(1501)]) {
    await assert.rejects(call(db, 'flow_take_offline', { p_owner: owner, p_flow: flow, p_reason: reason }), { code: '22023' });
  }
  assert.equal((await journal(db, owner)).length, 4);
  // A row about a scheme, a run or a list names it by its uuid, as a case row does (C1 review, F3).
  for (const kind of ['flow', 'run', 'list']) {
    await assert.rejects(rows(db, `select public.core_audit($1, 'owner', 'flow.export', $2, 'А1', '{}'::jsonb)`, [owner, kind]), { code: '23514' });
  }
  assert.equal((await rows(db, 'select public.verify_core_audit($1, 1) as v', [owner]))[0].v.ok, true);
  await db.close();
});

test('engine 10, 12: a run is append-only; the same segment or key returns the first row; actions and unknown fields are refused', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const { flow, sha256 } = await liveA1(db, owner);
  const first = segment({ flow, versionSha: sha256 });
  const saved = await commit(db, owner, flow, first);
  assert.deepEqual(saved, { state: 'saved', run: first.run, seg: 0, sha256: sha(first.text) });
  // The same (run, seg) with another text, and another run with the same key: the first row answers, nothing is written.
  assert.deepEqual(await commit(db, owner, flow, { ...segment({ flow, versionSha: sha256, run: first.run }) }),
    { state: 'exists', run: first.run, seg: 0, sha256: sha(first.text) });
  assert.deepEqual(await commit(db, owner, flow, segment({ flow, versionSha: sha256, key: first.key })),
    { state: 'exists', run: first.run, seg: 0, sha256: sha(first.text) });
  for (const [body, reason] of [[segment({ flow, versionSha: sha256, extra: { actions: [{ code: 'case.open' }] } }), 'actions'],
    [segment({ flow, versionSha: sha256, extra: { notes: 'x' } }), 'fields'],
    [segment({ flow, versionSha: sha256, key: 'sig:task:flow:signal' }), 'body'],
    [segment({ flow, versionSha: sha256, state: 'waiting' }), 'body'],
    [segment({ flow, versionSha: '0'.repeat(64) }), 'version']]) {
    assert.deepEqual(await commit(db, owner, flow, body), { state: 'invalid', reason }, reason);
  }
  assert.deepEqual(await commit(db, owner, flow, { run: randomUUID(), text: 'not json' }), { state: 'invalid', reason: 'json' });
  const later = segment({ flow, versionSha: sha256 });
  assert.deepEqual(await call(db, 'flow_commit_segment', { p_owner: owner, p_run: later.run, p_seg: 1, p_flow: flow, p_n: 1, p_body: later.text }),
    { state: 'invalid', reason: 'segment' });
  assert.equal(await one(db, 'select count(*)::int from public.flow_runs'), 1);
  const row = (await rows(db, 'select state, outcome, quality, idem_key, prev, subject_keys from public.flow_runs'))[0];
  assert.deepEqual(row, { state: 'succeeded', outcome: 'no_action', quality: 'complete', idem_key: first.key, prev: null, subject_keys: [`wallet:tron:${ADDRESS}`] });
  for (const statement of [`update public.flow_runs set body = '{}'`, 'delete from public.flow_runs', 'truncate public.flow_runs']) {
    await assert.rejects(db.query(statement), { code: '42501' }, statement);
  }
  // A direct insert by the server role still has to name its row and give its own sum.
  await assert.rejects(db.query(`insert into public.flow_runs (run_id, seg, owner_id, flow_id, n, body, sha256) values ($1, 0, $2, $3, 1, $4, $5)`,
    [randomUUID(), owner, flow, first.text, sha(first.text)]), { code: '22023' });
  await db.exec('reset role');
  for (const statement of [`update public.flow_runs set outcome = 'x'`, 'delete from public.flow_runs', 'truncate public.flow_runs']) {
    await assert.rejects(db.query(statement), { code: 'WC403' }, statement);
  }
  await db.exec('set role service_role');
  const decisions = (await journal(db, owner)).filter(item => item.action === 'run.decision');
  assert.deepEqual(decisions.map(item => item.detail), [{ flow, n: 1, versionSha256: sha256, seg: 0, sha256: sha(first.text), state: 'succeeded',
    outcome: 'no_action', quality: 'complete' }]);
  await db.close();
});

test('engine 20: a run stays on its version after the next release and after the archive', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const { flow, sha256 } = await liveA1(db, owner);
  const run = segment({ flow, versionSha: sha256 });
  await commit(db, owner, flow, run);
  const v2 = A1.replace('"value": "70"', '"value": "75"');
  assert.notEqual(v2, A1);
  await call(db, 'flow_save_draft', { p_owner: owner, p_flow: flow, p_rev: 1, p_name: 'А1', p_draft: v2 });
  await call(db, 'flow_request_release', { p_owner: owner, p_flow: flow, p_rev: 2, p_gates: gates, p_lists: [LIST] });
  assert.deepEqual(await call(db, 'flow_decide', { p_owner: owner, p_flow: flow, p_n: 2, p_decision: 'approve', p_note: null }),
    { state: 'live', n: 2, approval: 'self', replaced: 1 });
  // A new run on the old version is refused; the old run keeps its version.
  assert.deepEqual(await commit(db, owner, flow, segment({ flow, versionSha: sha256 })), { state: 'not_live' });
  let read = await call(db, 'flow_run_read', { p_owner: owner, p_run: run.run, p_with_version: true });
  assert.deepEqual([read.intact, read.flow.n, read.flow.sha256, read.flow.state, read.flow.body === A1], [true, 1, sha256, 'retired', true]);
  await call(db, 'flow_take_offline', { p_owner: owner, p_flow: flow, p_reason: 'Конец демо' });
  assert.equal((await call(db, 'flow_archive', { p_owner: owner, p_flow: flow })).state, 'archived');
  read = await call(db, 'flow_run_read', { p_owner: owner, p_run: run.run, p_with_version: true });
  assert.deepEqual([read.intact, read.flow.n, read.flow.state, read.flow.body === A1], [true, 1, 'archived', true]);
  assert.deepEqual((await call(db, 'flow_run_list', { p_owner: owner, p_flow: flow, p_before: null, p_limit: 50 })).map(item => [item.run, item.n]), [[run.run, 1]]);
  await db.close();
});

test('engine 24: a change of any stored text is found by flow_run_read, with or without a matching sum', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const { flow, sha256 } = await liveA1(db, owner);
  const runs = [segment({ flow, versionSha: sha256 }), segment({ flow, versionSha: sha256 }), segment({ flow, versionSha: sha256 })];
  for (const run of runs) await commit(db, owner, flow, run);
  const read = run => call(db, 'flow_run_read', { p_owner: owner, p_run: run.run, p_with_version: false });
  for (const run of runs) assert.equal((await read(run)).intact, true);
  await db.exec('reset role');
  // 1. The text changes and its sum is rewritten to match: the journal row of the decision still names the old sum.
  const forged = runs[0].text.replace('"no_action"', '"needs_person"');
  await db.exec(`set session_replication_role = replica`);
  await db.query('update public.flow_runs set body = $1, sha256 = $2 where run_id = $3', [forged, sha(forged), runs[0].run]);
  // 2. The text changes and the sum stays: the check is dropped first, as only someone with the database owner's key could.
  await db.exec('alter table public.flow_runs drop constraint flow_runs_sha256_check');
  await db.query('update public.flow_runs set body = $1 where run_id = $2', [runs[1].text.replace('"complete"', '"partial"'), runs[1].run]);
  // 3. The version's text changes under the run.
  await db.exec('alter table public.flow_versions drop constraint flow_versions_sha256_check');
  await db.query('update public.flow_versions set body = $1 where flow_id = $2', [A1.replace('"70"', '"7"'), flow]);
  await db.exec(`set session_replication_role = origin`);
  await db.exec('set role service_role');
  const [first, second, third] = [await read(runs[0]), await read(runs[1]), await read(runs[2])];
  assert.deepEqual([first.intact, first.segments[0].intact, first.journal.sha256 === sha(runs[0].text)], [false, true, true]);
  assert.deepEqual([second.intact, second.segments[0].intact], [false, false]);
  assert.deepEqual([third.intact, third.flow.intact, third.flow.body], [false, false, null]);
  // The export of the changed version is refused and leaves its own row.
  assert.deepEqual(await call(db, 'flow_log_export', { p_owner: owner, p_flow: flow, p_n: 1, p_files: null }), { state: 'mismatch', n: 1, sha256 });
  assert.equal((await journal(db, owner)).at(-1).action, 'evidence.mismatch');
  await db.close();
});

test('engine 7: the named queries and the readers change no row of any table', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const { flow, list } = await liveA1(db, owner);
  const report = await one(db, `insert into public.wallet_reports (owner_id, chain, address, report, digest, generated_at)
    values ($1, 'tron', $2, $3::jsonb, 'd', now()) returning id`, [owner, ADDRESS, JSON.stringify({ score: 82, verdict: 'high', level: 'high',
    flags: [{ code: 'mixer', severity: 'high' }, { code: 'mixer', severity: 'high' }, { code: 'young', severity: 'low' }],
    counterparties: [{}, {}], complete: false, generatedAt: '2026-12-01T03:00:00.000Z' })]);
  await db.exec('reset role');
  const tables = (await rows(db, `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'auth') and c.relkind = 'r' order by 1`)).map(row => row.relname);
  const snapshot = async () => {
    const parts = [];
    for (const table of tables) {
      const schema = table === 'users' ? 'auth' : 'public';
      parts.push(table + ':' + await one(db, `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from ${schema}.${table} t`));
    }
    return parts;
  };
  const before = await snapshot();
  await db.exec('set role service_role');
  const summary = await call(db, 'flow_report', { p_owner: owner, p_report: report });
  assert.deepEqual(summary, { id: report, chain: 'tron', address: ADDRESS, sha256: summary.sha256, score: '82', verdict: 'high', level: 'high',
    flagCodes: ['mixer', 'young'], highFlags: 2, counterparties: 2, coverage: 'partial', generatedAt: '2026-12-01T03:00:00.000Z' });
  assert.match(summary.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(await one(db, 'select public.flow_list_contains($1, null, $2, $3, $4)', [owner, LIST, 'tron', ADDRESS]), { hit: false, listId: list });
  assert.deepEqual(await call(db, 'flow_subject_history', { p_owner: owner, p_chain: 'tron', p_address: ADDRESS }), { openCase: false, closedCases: 0 });
  await call(db, 'flow_read', { p_owner: owner, p_flow: flow });
  await call(db, 'flow_version', { p_owner: owner, p_flow: flow, p_n: null });
  await call(db, 'flow_list', { p_owner: owner });
  await call(db, 'flow_run_list', { p_owner: owner, p_flow: null, p_before: null, p_limit: 10 });
  await db.exec('reset role');
  assert.deepEqual(await snapshot(), before);
  await db.close();
});

test('subject.history: whether a case about the wallet is open, never which one; closed cases as a count and the last code (review F1)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const conclusion = { id: 'c1', text: 'Адрес — депозит сервиса.', savedAt: '2026-12-17T00:00:00Z', savedInVersion: 1, evidenceVersion: 1, citations: [] };
  const doc = { title: 'Кейс', addresses: [{ address: ADDRESS, chain: 'tron' }], snapshots: [], conclusion };
  const [open, closed] = [randomUUID(), randomUUID()];
  for (const id of [open, closed]) assert.equal(await one(db, `select public.commit_wallet_case($1, 'owner', $2, 0, $3::jsonb)`, [owner, id, JSON.stringify(doc)]), 1);
  assert.equal(await one(db, `select public.transition_case($1, 'owner', $2, 0, 'close', $3::jsonb)`,
    [owner, closed, JSON.stringify({ disposition: 'suspicion', reason: 'Средства дошли до санкционного сервиса' })]), 'saved');
  const history = await call(db, 'flow_subject_history', { p_owner: owner, p_chain: 'tron', p_address: ADDRESS });
  assert.deepEqual(history, { openCase: true, closedCases: 1, lastDisposition: 'suspicion' });
  for (const id of [open, closed]) assert.equal(JSON.stringify(history).includes(id), false, 'no id of a case');
  assert.deepEqual(await call(db, 'flow_subject_history', { p_owner: owner, p_chain: 'tron', p_address: 'TOtherSyntheticAddressForTestsXXXX' }),
    { openCase: false, closedCases: 0 });
  await db.close();
});

test('engine 25 (database): a list of a live or requested version needs the fresh code; each write is one list.change row; removal is an expiry mark', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const { flow, list, sha256 } = await liveA1(db, owner);
  const other = (await call(db, 'wallet_named_create', { p_owner: owner, p_name: 'Прочие', p_category: 'custom' })).id;
  const rows1 = [{ kind: 'wallet_address', value: ADDRESS, chain: 'tron', reason: 'Свой кошелёк' }];
  const changes = async () => (await journal(db, owner)).filter(row => row.action === 'list.change').length;
  const start = await changes();
  assert.equal(await call(db, 'wallet_named_live', { p_owner: owner, p_list: list }), true);
  assert.equal(await call(db, 'wallet_named_live', { p_owner: owner, p_list: other }), false);
  // Old code: nothing is written, not even a journal row.
  assert.equal(await call(db, 'wallet_named_insert', { p_owner: owner, p_list: list, p_rows: rows1, p_fresh: false }), -2);
  assert.equal(await one(db, 'select count(*)::int from public.wallet_named_entries'), 0);
  assert.equal(await changes(), start);
  // A list no live version reads takes the owner level.
  assert.equal(await call(db, 'wallet_named_insert', { p_owner: owner, p_list: other, p_rows: rows1, p_fresh: false }), 1);
  assert.equal(await call(db, 'wallet_named_insert', { p_owner: owner, p_list: list, p_rows: rows1, p_fresh: true }), 1);
  assert.equal(await changes(), start + 2);
  const entry = await one(db, 'select id from public.wallet_named_entries where list_id = $1', [list]);
  assert.deepEqual(await one(db, 'select public.flow_list_contains($1, $2::uuid[], $3, $4, $5)', [owner, `{${list}}`, LIST, 'tron', ADDRESS]),
    { hit: true, listId: list, entryId: entry });
  // A run names the entry; then the entry is «removed».
  const run = segment({ flow, versionSha: sha256, doc: { trusted: { hit: true, listId: list, entryId: entry } } });
  await commit(db, owner, flow, run);
  assert.equal(await call(db, 'wallet_named_expire', { p_owner: owner, p_list: list, p_entry: entry, p_fresh: false }), 'fresh_required');
  assert.equal(await changes(), start + 2);
  assert.equal(await call(db, 'wallet_named_expire', { p_owner: owner, p_list: list, p_entry: entry, p_fresh: true }), 'saved');
  assert.equal(await changes(), start + 3);
  const kept = (await rows(db, `select id, valid_until::text as until, (valid_until < (now() at time zone 'UTC')::date) as expired from public.wallet_named_entries where id = $1`, [entry]))[0];
  assert.deepEqual([kept.id, kept.expired], [entry, true]);
  assert.deepEqual(await one(db, 'select public.flow_list_contains($1, $2::uuid[], $3, $4, $5)', [owner, `{${list}}`, LIST, 'tron', ADDRESS]), { hit: false, listId: list });
  const named = JSON.parse((await call(db, 'flow_run_read', { p_owner: owner, p_run: run.run, p_with_version: false })).segments[0].body);
  assert.equal(named.doc.trusted.entryId, entry);
  const shown = await one(db, 'select public.flow_named_entries($1, $2::uuid[])', [owner, `{${entry}}`]);
  assert.deepEqual(shown.map(item => [item.entryId, item.listName, item.validUntil === kept.until]), [[entry, LIST, true]]);
  assert.deepEqual(await one(db, 'select public.flow_named_entries($1, $2::uuid[])', [randomUUID(), `{${entry}}`]), []);
  // Adding the address again brings the same row back.
  assert.equal(await call(db, 'wallet_named_insert', { p_owner: owner, p_list: list, p_rows: rows1, p_fresh: true }), 1);
  assert.equal(await one(db, 'select count(*)::int from public.wallet_named_entries where list_id = $1', [list]), 1);
  assert.equal(await call(db, 'wallet_named_archive', { p_owner: owner, p_list: list, p_fresh: false }), 'fresh_required');
  assert.equal(await call(db, 'wallet_named_archive', { p_owner: owner, p_list: list, p_fresh: true }), 'saved');
  assert.deepEqual((await rows(db, 'select name from public.wallet_named_list_summary($1)', [owner])).map(item => item.name), ['Прочие']);
  assert.equal(await one(db, 'select count(*)::int from public.wallet_named_entries'), 2);
  assert.equal(await call(db, 'wallet_named_insert', { p_owner: owner, p_list: list, p_rows: rows1, p_fresh: true }), -1);
  // The journal names lists and entries by number only (C-33).
  for (const row of (await journal(db, owner)).filter(item => item.action === 'list.change')) {
    assert.doesNotMatch(JSON.stringify(row.detail), /Свой|Прочие|доверенные|TDemo|trusted|custom/);
  }
  // A list pinned by a version that waits for approval takes the fresh code as well: approval would make its entries
  // live inputs at once, with no fresh code given for them (review F3). A rejected version pins nothing.
  const waiting = (await call(db, 'wallet_named_create', { p_owner: owner, p_name: 'Ожидание', p_category: 'trusted' })).id;
  const pending = await call(db, 'flow_create', { p_owner: owner, p_name: 'Б', p_draft: A1.replaceAll(`"${LIST}"`, '"Ожидание"') });
  assert.equal((await call(db, 'flow_request_release', { p_owner: owner, p_flow: pending.id, p_rev: 1, p_gates: gates, p_lists: ['Ожидание'] })).state,
    'requested');
  assert.equal(await call(db, 'wallet_named_live', { p_owner: owner, p_list: waiting }), true);
  const before = await changes();
  assert.equal(await call(db, 'wallet_named_insert', { p_owner: owner, p_list: waiting, p_rows: rows1, p_fresh: false }), -2);
  assert.equal(await one(db, 'select count(*)::int from public.wallet_named_entries where list_id = $1', [waiting]), 0);
  assert.equal(await call(db, 'wallet_named_insert', { p_owner: owner, p_list: waiting, p_rows: rows1, p_fresh: true }), 1);
  const pinned = await one(db, 'select id from public.wallet_named_entries where list_id = $1', [waiting]);
  assert.equal(await call(db, 'wallet_named_expire', { p_owner: owner, p_list: waiting, p_entry: pinned, p_fresh: false }), 'fresh_required');
  assert.equal(await call(db, 'wallet_named_archive', { p_owner: owner, p_list: waiting, p_fresh: false }), 'fresh_required');
  assert.equal(await changes(), before + 1);
  assert.equal((await call(db, 'flow_decide', { p_owner: owner, p_flow: pending.id, p_n: 1, p_decision: 'reject', p_note: 'Нет теста на список' })).state,
    'rejected');
  assert.equal(await call(db, 'wallet_named_live', { p_owner: owner, p_list: waiting }), false);
  assert.equal(await call(db, 'wallet_named_expire', { p_owner: owner, p_list: waiting, p_entry: pinned, p_fresh: false }), 'saved');
  // Deleting rows is no longer possible for the server role (migration 2, 20261217070300).
  await assert.rejects(db.query('delete from public.wallet_named_entries'), { code: '42501' });
  await assert.rejects(db.query('delete from public.wallet_named_lists'), { code: '42501' });
  await db.close();
});

test('engine 14, 15: the pool flows stops runs at its cap and at 0; the part flows refuses a segment over 50 MiB', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = await user(db, 'owner@fixture.invalid');
  await db.exec('set role service_role');
  const reserve = () => one(db, `select public.reserve_budget('flows', 1, '')`);
  const today = `(now() at time zone 'utc')::date`;
  assert.equal(await reserve(), 'ok');
  assert.deepEqual((await rows(db, `select cap, used from public.core_budget where pool = 'flows' and day = ${today}`))[0], { cap: 300, used: 1 });
  await db.query(`update public.core_budget set used = 299 where pool = 'flows' and day = ${today}`);
  // Two writers at the last unit: the lock lets one through.
  assert.deepEqual([await reserve(), await reserve()], ['ok', 'pool']);
  await db.query(`update public.core_budget set cap = 0, used = 0 where pool = 'flows' and day = ${today}`);
  assert.equal(await reserve(), 'pool', 'cap 0 is the emergency stop');
  await assert.rejects(one(db, `select public.reserve_budget('flows', 1, 'someone')`), { code: '22023' });
  const { flow, sha256 } = await liveA1(db, owner);
  await db.exec('reset role');
  const original = await one(db, `select pg_get_functiondef('public.core_space_caps()'::regprocedure)`);
  await db.exec(`create or replace function public.core_space_caps() returns table(part text, cap bigint) language sql stable set search_path = '' as $$
    values ('database', ${400 * MiB}::bigint), ('reserve', ${450 * MiB}::bigint), ('guest_copies', ${60 * MiB}::bigint), ('cases', ${100 * MiB}::bigint),
      ('cases_day', ${20 * MiB}::bigint), ('audit', ${20 * MiB}::bigint), ('signals', ${30 * MiB}::bigint), ('flows', 1::bigint),
      ('other', ${60 * MiB}::bigint) $$;`);
  await db.exec('set role service_role');
  await assert.rejects(commit(db, owner, flow, segment({ flow, versionSha: sha256 })), { code: 'WC416', message: 'flows_storage_limit' });
  await assert.rejects(call(db, 'flow_create', { p_owner: owner, p_name: 'Б', p_draft: '{}' }), { code: 'WC416' });
  assert.equal(await one(db, 'select count(*)::int from public.flow_runs'), 0);
  assert.equal((await journal(db, owner)).filter(row => row.action === 'run.decision').length, 0);
  await db.exec('reset role');
  await db.exec(original);
  await db.exec('set role service_role');
  assert.equal((await commit(db, owner, flow, segment({ flow, versionSha: sha256 }))).state, 'saved');
  const parts = await rows(db, 'select part, cap::bigint / 1048576 as mib from public.core_space() order by part');
  // The part of C2 (20261217030000) stays next to it, and MS1's «Рынок: партии» (20261217050000) joins them.
  assert.deepEqual(parts.map(row => [row.part, Number(row.mib)]),
    [['audit', 20], ['cases', 100], ['database', 400], ['flows', 50], ['guest_copies', 60], ['market', 40], ['other', 60], ['signals', 30]]);
  assert.ok(Number(await one(db, `select added_30d from public.core_space() where part = 'flows'`)) > 0);
  // Each writer of the engine takes the owner's lock before it reads.
  for (const name of ['flow_create', 'flow_save_draft', 'flow_request_release', 'flow_decide', 'flow_take_offline', 'flow_archive',
    'flow_commit_segment', 'wallet_named_create', 'wallet_named_insert', 'wallet_named_expire', 'wallet_named_archive']) {
    const source = await one(db, 'select prosrc from pg_proc where proname = $1', [name]);
    assert.ok(source.indexOf("pg_advisory_xact_lock(hashtextextended('flows:'") >= 0 && source.indexOf("pg_advisory_xact_lock") < source.indexOf('from public.'), name);
  }
  await db.close();
});
