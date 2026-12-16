/* Dropping the 13 unused tables, run in PGlite over the migrations in the order the owner applies them:
   every migration already live, then 20261216120000, 20261216120100, 20261216130000 and the drop. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const root = path.join(__dirname, '..');
const migrations = path.join(root, 'supabase', 'migrations');
const LAST_LIVE = '20261203121121';
const PENDING = ['20261216120000', '20261216120100', '20261216130000'];
const DROP = '20261216140000_drop_unused_tables.sql';
const NEVER_APPLIED = ['20261203023000_wallet_alert_email.sql', '20261208150000_wallet_decision_rules.sql'];

const DROPPED_TABLES = [
  'community_reports', 'community_evidence', 'community_actions', 'community_moderators',
  'wallet_alert_webhooks', 'wallet_alert_deliveries', 'wallet_demo_application_reviews', 'wallet_demo_review_workflows',
  'wallet_report_api_keys', 'wallet_transaction_api_checks', 'wallet_demo_transfer_workspaces', 'wallet_case_reviews',
  'wallet_demo_list_hits',
];
const KEPT_TABLES = [
  'public.wallet_address_mentions', 'public.wallet_assistant_questions', 'public.wallet_assistant_threads',
  'public.wallet_case_packages', 'public.wallet_case_stream_leases', 'public.wallet_case_versions', 'public.wallet_cases',
  'public.wallet_check_batch_rows', 'public.wallet_check_batches', 'public.wallet_check_snapshots',
  'public.wallet_deep_check_jobs', 'public.wallet_entity_reviews', 'public.wallet_monitor_alert_history',
  'public.wallet_monitor_events', 'public.wallet_monitor_seen_transactions', 'public.wallet_monitors',
  'public.wallet_named_entries', 'public.wallet_named_lists', 'public.wallet_personal_addresses', 'public.wallet_reports',
  'public.wallet_source_snapshots', 'public.wallet_transaction_analyses', 'public.wallet_tron_transfer_index',
  'wallet_mentions_private.analysis_origins',
];
// Functions that only read or write the dropped tables. Their bodies are text, so Postgres does not tie them to the tables.
const DROPPED_FUNCTIONS = [
  'community_actions_append_only()', 'community_touch()',
  'queue_wallet_alert_delivery()', 'enable_wallet_alert_webhook(uuid,text)', 'disable_wallet_alert_webhook(uuid,uuid)',
  'claim_wallet_alert_deliveries()',
  'latest_wallet_demo_reviews(uuid)',
  'record_wallet_demo_review(uuid,text,uuid,integer,text,text,text,boolean,integer,text[],text)',
  'save_wallet_demo_workflow(uuid,text,uuid,integer,text[])',
  'create_wallet_report_api_key(uuid,uuid,text,text,integer)', 'create_wallet_report_api_key(uuid,uuid,text,text,integer,text)',
  'revoke_wallet_report_api_key(uuid,uuid)', 'read_wallet_report_with_key(text,uuid)',
  'read_wallet_transaction_with_key(text,uuid)', 'claim_wallet_transaction_api_check(text,uuid,jsonb)',
  'finish_wallet_transaction_api_check(text,uuid,uuid,text,jsonb)',
  'start_wallet_case_review(uuid,uuid,uuid,integer,text)', 'update_wallet_case_review(uuid,uuid,text,text,text)',
  'resubmit_wallet_case_review(uuid,uuid,uuid,integer,uuid,text)', 'list_wallet_case_review_inbox(uuid,text,text,text,integer)',
  'wallet_demo_screen(uuid,jsonb,uuid,text,jsonb)',
].map(signature => `public.${signature}`);
// The one trigger on a kept table that wrote to a dropped table (every monitoring alert queued a webhook delivery).
const DROPPED_TRIGGERS = ['public.wallet_monitor_events.wallet_alert_deliveries_enqueue'];

// schema.name(argument types), whatever the search_path.
const signature = `n.nspname||'.'||p.proname||'('||coalesce((select string_agg(format_type(t, null), ',' order by i)
  from unnest(p.proargtypes::oid[]) with ordinality a(t, i)), '')||')'`;
const files = () => fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort();

async function supabase(options) {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite(options);
  // The parts of Supabase the migrations refer to.
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz, created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create schema if not exists extensions; grant usage on schema public, auth to anon, authenticated, service_role;`);
  return db;
}

async function apply(db, list) {
  for (const file of list) {
    await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8')).catch(error => { throw new Error(`${file}: ${error.message}`); });
  }
}

async function rows(db, sql) {
  return (await db.query(sql)).rows.map(row => JSON.stringify(row));
}

// Everything the drop must leave alone: tables with their RLS, grants, policies, constraints and triggers, and functions.
async function catalog(db) {
  const tables = await rows(db, `select n.nspname||'.'||c.relname as name, c.relrowsecurity, c.relforcerowsecurity, c.relacl::text as acl,
      (select array_agg(a.attname||'='||a.attacl::text order by a.attname) from pg_attribute a where a.attrelid=c.oid and a.attacl is not null) as column_acl
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p','v','m') and n.nspname in ('public','wallet_mentions_private') order by 1`);
  const policies = await rows(db, `select schemaname||'.'||tablename as name, policyname, permissive, roles::text, cmd, qual, with_check
    from pg_policies where schemaname in ('public','wallet_mentions_private') order by 1, 2`);
  const constraints = await rows(db, `select n.nspname||'.'||c.relname as name, k.conname, pg_get_constraintdef(k.oid) as definition
    from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','wallet_mentions_private') order by 1, 2`);
  const triggers = await rows(db, `select n.nspname||'.'||c.relname||'.'||t.tgname as name, pg_get_triggerdef(t.oid) as definition
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where not t.tgisinternal and n.nspname in ('public','wallet_mentions_private') order by 1`);
  const functions = await rows(db, `select ${signature} as name, p.prosecdef, p.proconfig::text as config,
      p.proacl::text as acl, md5(p.prosrc) as body
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','wallet_mentions_private') order by 1`);
  return { tables, policies, constraints, triggers, functions };
}

const named = list => list.map(row => JSON.parse(row).name);

test('drop of unused tables: owner order, 13 tables and their functions gone, everything else untouched', { timeout: 300_000 }, async () => {
  for (const file of NEVER_APPLIED) assert.equal(fs.existsSync(path.join(migrations, file)), false, `${file} was never applied and must be deleted`);
  const all = files();
  assert.deepEqual(all.filter(file => file.split('_')[0] > LAST_LIVE).slice(0, 4), [...PENDING.map(stamp => all.find(file => file.startsWith(`${stamp}_`))), DROP],
    'after the live migrations come 120000, 120100, 130000 and then the drop');
  const dropAt = all.indexOf(DROP);

  const db = await supabase();
  await apply(db, all.slice(0, dropAt));
  const before = await catalog(db);
  for (const table of DROPPED_TABLES) assert.ok(named(before.tables).includes(`public.${table}`), `${table} exists before the drop`);
  assert.deepEqual(named(before.tables).filter(name => !DROPPED_TABLES.includes(name.replace('public.', ''))).sort(), [...KEPT_TABLES].sort());
  for (const fn of DROPPED_FUNCTIONS) assert.ok(named(before.functions).includes(fn), `${fn} exists before the drop`);
  for (const trigger of DROPPED_TRIGGERS) assert.ok(named(before.triggers).includes(trigger), `${trigger} exists before the drop`);

  await apply(db, [DROP]);
  const after = await catalog(db);
  for (const table of DROPPED_TABLES) {
    assert.equal((await db.query(`select to_regclass($1) as found`, [`public.${table}`])).rows[0].found, null, `${table} is dropped`);
  }
  assert.deepEqual(named(after.tables).sort(), [...KEPT_TABLES].sort());
  const kept = list => list.filter(row => KEPT_TABLES.includes(JSON.parse(row).name));
  // RLS flags, table and column grants, policies and constraints of every remaining table are exactly as before.
  assert.deepEqual(after.tables, kept(before.tables));
  assert.deepEqual(after.policies, kept(before.policies));
  assert.deepEqual(after.constraints, kept(before.constraints));
  const keptTrigger = row => KEPT_TABLES.some(table => JSON.parse(row).name.startsWith(`${table}.`));
  assert.deepEqual(after.triggers, before.triggers.filter(row => keptTrigger(row) && !DROPPED_TRIGGERS.includes(JSON.parse(row).name)));
  // Functions: the listed ones are gone, every other one keeps its body, grants, owner rights and settings.
  assert.deepEqual(after.functions, before.functions.filter(row => !DROPPED_FUNCTIONS.includes(JSON.parse(row).name)));

  // No remaining function body names a dropped table (plpgsql and string SQL bodies are not dependency-tracked).
  const pattern = new RegExp(`\\b(${DROPPED_TABLES.join('|')})\\b`, 'i');
  const bodies = (await db.query(`select ${signature} as name, p.prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','wallet_mentions_private')`)).rows;
  assert.deepEqual(bodies.filter(row => pattern.test(row.prosrc)).map(row => row.name), []);
  // SQL-language bodies are checked again against the current tables; nothing is kept.
  const definitions = (await db.query(`select pg_get_functiondef(p.oid) as definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    join pg_language l on l.oid=p.prolang where n.nspname in ('public','wallet_mentions_private') and l.lanname='sql'`)).rows;
  assert.ok(definitions.length >= 10);
  await db.exec('begin; set local check_function_bodies = on;');
  try {
    for (const { definition } of definitions) await db.exec(definition);
  } finally {
    await db.exec('rollback;');
  }

  // A second run changes nothing.
  await apply(db, [DROP]);
  assert.deepEqual(await catalog(db), after);
  await db.close();
});

test('drop of unused tables: no code in src/ reads a dropped table or calls a dropped function', () => {
  const sources = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) sources.push([path.relative(root, file), fs.readFileSync(file, 'utf8')]);
    }
  };
  walk(path.join(root, 'src'));
  const names = [...DROPPED_TABLES, ...DROPPED_FUNCTIONS.map(fn => fn.slice('public.'.length, fn.indexOf('(')))];
  const pattern = new RegExp(`\\b(${names.join('|')})\\b`);
  assert.deepEqual(sources.filter(([, text]) => pattern.test(text)).map(([file]) => file), []);
});

// Names of every function the site calls with rpc(), read from src/.
function rpcNames() {
  const found = new Set();
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(file); continue; }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue;
      for (const call of fs.readFileSync(file, 'utf8').matchAll(/\.rpc\(([^,{]*)/g)) {
        const literals = [...call[1].matchAll(/["'`]([a-z0-9_]+)["'`]/g)].map(match => match[1]);
        assert.ok(literals.length, `${path.relative(root, file)}: rpc() name must be a string literal: ${call[0]}`);
        literals.forEach(name => found.add(name));
      }
    }
  };
  walk(path.join(root, 'src'));
  return found;
}

test('drop of unused tables: every function the site calls with rpc() still runs after all migrations', { timeout: 300_000 }, async () => {
  // Timestamps stay text, as the site receives them, so microseconds survive a round trip.
  const db = await supabase({ parsers: { 1184: value => value } });
  await apply(db, files());
  const owner = (await db.query(`insert into auth.users(email) values ('owner@fixture.invalid') returning id`)).rows[0].id;
  await db.exec('set role service_role');
  const called = new Set();
  const json = value => (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) || Array.isArray(value)
    ? JSON.stringify(value) : value;
  const call = async (name, args) => {
    called.add(name);
    const keys = Object.keys(args);
    const sql = `select * from public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')})`;
    const result = await db.query(sql, keys.map(key => json(args[key]))).catch(error => { throw new Error(`${name}: ${error.message}`); });
    return result.rows;
  };
  const one = async (name, args) => {
    const result = await call(name, args);
    assert.equal(result.length, 1, `${name} returns one row`);
    return Object.values(result[0])[0];
  };

  const tron = 'TFixtureAddress1' + '1'.repeat(18);
  const watched = 'TFixtureAddress2' + '2'.repeat(18);
  const tx = 'a'.repeat(64), later = 'b'.repeat(64), digest = 'c'.repeat(64);
  const generatedAt = new Date(Date.now() - 3_600_000).toISOString();
  const report = (address, extra = {}) => ({ chain: 'tron', address, complete: true, generatedAt, verdict: 'low', level: 'low', score: 5,
    evidence: [{ txId: tx, direction: 'incoming' }], ...extra });

  // Cases, their header and journal (wave C1), assistant threads and questions.
  const caseId = randomUUID(), thread = randomUUID();
  assert.equal(await one('commit_wallet_case', { p_owner: owner, p_actor: 'owner', p_case: caseId, p_base: 0,
    p_document: { title: 'Fixture case', addresses: [{ address: tron, chain: 'tron' }] } }), 1);
  const reason = 'Fixture reason of twenty characters or more';
  assert.equal(await one('transition_case', { p_owner: owner, p_actor: 'owner', p_case: caseId, p_rev: 0, p_action: 'close',
    p_detail: { disposition: 'insufficient_data', reason } }), 'saved');
  assert.equal(await one('transition_case', { p_owner: owner, p_actor: 'owner', p_case: caseId, p_rev: 1, p_action: 'reopen',
    p_detail: { reason, priority: 'high' } }), 'saved');
  const version = 1;
  assert.equal((await one('log_case_export', { p_owner: owner, p_case: caseId, p_version: version, p_format: 'json', p_lang: 'en',
    p_files: { fileSha256: 'f'.repeat(64) } })).state, 'ok');
  assert.equal((await call('read_core_audit', { p_owner: owner, p_object_kind: 'case', p_object_id: caseId, p_action: null, p_before: null, p_limit: 50 })).length, 4);
  assert.deepEqual(await one('verify_core_audit', { p_owner: owner, p_from: 1 }), { ok: true, checked: 4, next: null,
    head: { seq: 4, hash: (await call('read_core_audit', { p_owner: owner, p_object_kind: null, p_object_id: null, p_action: null, p_before: null, p_limit: 1 }))[0].hash } });
  assert.equal(await one('edit_wallet_assistant_thread', { p_owner: owner, p_case: caseId, p_version: version, p_thread: thread,
    p_revision: 0, p_title: 'Fixture thread', p_archived: null }), 'saved');
  assert.equal((await one('list_wallet_assistant_threads', { p_owner: owner, p_case: caseId, p_version: version })).length, 1);
  assert.equal(await one('record_wallet_thread_question', { p_owner: owner, p_case: caseId, p_version: version, p_thread: thread,
    p_request: randomUUID(), p_question: { text: 'In thread' } }), 'saved');
  assert.equal(await one('record_wallet_assistant_question', { p_owner: owner, p_case: caseId, p_version: version,
    p_request: randomUUID(), p_question: { text: 'Without thread' } }), 'saved');
  assert.equal((await call('list_wallet_thread_questions', { p_owner: owner, p_case: caseId, p_version: version, p_thread: thread, p_before: null })).length, 1);
  assert.equal((await call('list_wallet_assistant_questions', { p_owner: owner, p_case: caseId, p_version: version, p_before: null })).length, 1);

  // Deep checks: queue, collect, stop, resume, finish.
  const first = randomUUID(), period = { from: '2026-01-01', to: '2026-01-31' };
  assert.deepEqual(await one('enqueue_wallet_deep_checks', { p_owner: owner, p_case: caseId, p_runs: [{ id: first, address: tron, period }] }), { ids: [first] });
  const job = await one('claim_wallet_deep_check', { p_id: first });
  assert.equal(job.id, first);
  assert.equal(await one('save_wallet_history_page', { p_id: first, p_lease: job.lease_id, p_step: 1, p_rows: [], p_cursor: { page: 2 } }), true);
  assert.equal(await one('stop_wallet_deep_check', { p_owner: owner, p_case: caseId, p_id: first }), 'stopped');
  const resumed = (await one('resume_wallet_deep_check', { p_owner: owner, p_case: caseId, p_source: first })).id;
  const resumedJob = await one('claim_wallet_deep_check', { p_id: resumed });
  assert.equal(await one('finish_wallet_deep_check', { p_id: resumed, p_lease: resumedJob.lease_id,
    p_report: { ...report(tron), id: resumed }, p_error: null }), true);
  assert.equal((await db.query('select state from public.wallet_deep_check_jobs where id=$1', [resumed])).rows[0].state, 'saved');

  // The radar (wave C2): baseline, a scheduled check whose rise hands its signal to emit_signal, and the task of the wallet.
  const baseline = await one('start_wallet_monitor', { p_owner: owner, p_report: report(watched), p_digest: digest, p_label: 'Fixture monitor' });
  const monitors = await one('list_monitored_wallets', { p_owner: owner });
  assert.equal(monitors.length, 1);
  const lease = (await db.query(`update public.wallet_monitors set next_check_at = date_trunc('second', now()) + interval '1 hour',
    check_lease_until = date_trunc('second', now()) + interval '1 hour' where id = $1 returning next_check_at`, [monitors[0].id])).rows[0].next_check_at;
  const group = `wallet:tron:${watched}`, checkedAt = new Date().toISOString();
  const rise = [{ kind: 'score', reference: 5, score: 9 }];
  const signal = { v: 1, source: 'monitor', kind: 'wallet.risk_changed', rule: { code: 'monitor.score', version: 1 }, coRules: [], severity: 'low',
    dataKind: 'public', subjects: [group], occurredAt: null, detectedAt: checkedAt, coverage: { state: 'complete', notes: [] },
    dedupeKey: `monitor:tron:${watched}:${digest}`, groupKey: group, facts: { level: 'low', score: 9, reasons: rise } };
  assert.equal(await one('finish_wallet_monitor_scheduled', { p_monitor: monitors[0].id, p_baseline: baseline, p_lease: lease,
    p_report: report(watched, { generatedAt: checkedAt, score: 9 }), p_digest: digest, p_changes: { transactions: [later], rise },
    p_next: new Date(Date.now() + 86_400_000).toISOString(), p_signal: signal }), 1);
  const listed = await one('list_core_tasks', { p_owner: owner, p_state: 'open', p_kind: null, p_priority: null, p_case: null, p_source: 'monitor',
    p_before: null, p_before_id: null, p_limit: 31 });
  assert.equal(listed.rows.length, 1);
  const task = listed.rows[0].id;
  assert.equal((await one('read_core_task', { p_owner: owner, p_task: task })).signals.length, 1);
  assert.equal(await one('task_transition', { p_owner: owner, p_task: task, p_rev: 0, p_action: 'start', p_detail: {} }), 'saved');
  assert.equal(await one('task_comment', { p_owner: owner, p_task: task, p_text: 'Fixture comment' }), 'saved');
  const opened = randomUUID();
  assert.equal(await one('task_open_case', { p_owner: owner, p_task: task, p_rev: 1, p_case: opened,
    p_document: { title: 'Fixture signal case', addresses: [{ address: watched, chain: 'tron' }] } }), 'saved');
  assert.equal((await one('read_case_tasks', { p_owner: owner, p_case: opened })).length, 1);
  const todo = await one('open_todo', { p_owner: owner, p_title: 'Fixture own task', p_due: null, p_case: null });
  assert.equal(todo.result, 'saved');
  assert.equal(await one('task_link_case', { p_owner: owner, p_task: todo.task_id, p_rev: 0, p_case: caseId }), 'saved');
  assert.ok(await one('core_notice', { p_owner: owner, p_what: 'factor_changed' }));
  assert.equal(await one('core_inbox_badge', { p_owner: owner }), 1);
  assert.equal(await one('core_space_notices', {}), 0);
  // Radar signals from before the move (journal rows `legacy.alert`): this owner has none.
  assert.deepEqual(await one('read_legacy_alerts', { p_owner: owner, p_wallet: `wallet:tron:${watched}`, p_alert: null, p_offset: 0 }), []);
  assert.deepEqual(await one('read_legacy_alerts', { p_owner: owner, p_wallet: null, p_alert: randomUUID(), p_offset: 0 }), []);

  // Batch checks.
  const batch = randomUUID();
  assert.equal(await one('create_wallet_check_batch', { p_owner: owner, p_batch: batch, p_digest: digest,
    p_rows: [{ position: 1, address: tron, chain: 'tron', state: 'pending' }] }), 'ok');
  const row = await one('claim_wallet_check_batch_row', { p_owner: owner, p_batch: batch });
  assert.equal(row.state, 'running');
  assert.equal(await one('finish_wallet_check_batch_row', { p_owner: owner, p_batch: batch, p_position: 1, p_lease: row.lease_id,
    p_report: report(tron), p_digest: digest }), 'ok');

  // Personal list and reviews of its labels.
  assert.equal(await one('import_wallet_personal_addresses', { p_owner: owner,
    p_rows: [{ chain: 'tron', address: tron, category: 'blacklist', label: 'Fixture label', reason: 'Fixture', source: 'Fixture' }] }), 1);
  const [entry] = await call('list_wallet_personal_addresses_v2', { p_owner: owner, p_chain: null, p_category: null, p_query: null, p_offset: 0 });
  assert.equal(entry.address, tron);
  assert.equal(await one('record_wallet_entity_review', { p_owner: owner, p_entry: entry.id, p_id: randomUUID(), p_expected: 0,
    p_label_updated_at: entry.updated_at, p_decision: 'disputed', p_confidence: null, p_rationale: 'Fixture rationale', p_evidence_url: null }), 'saved');
  const [added] = await call('mutate_wallet_personal_address', { p_owner: owner, p_action: 'add', p_entry: null, p_updated_at: null,
    p_row: { chain: 'tron', address: watched, category: 'trusted', label: 'Fixture trusted', reason: '', source: '' } });
  assert.equal(added.outcome, 'saved');

  // Transactions and the TRON transfer index.
  assert.equal(await one('save_wallet_transaction_analysis', { p_owner: owner, p_id: randomUUID(), p_observed_at: generatedAt,
    p_result: { transaction: { chain: 'tron', txId: tx, status: 'confirmed', transfers: [{ from: tron, to: watched }] } } }), true);
  assert.equal(await one('publish_tron_transfer_index', { p_address: tron, p_window_start_ms: 0, p_window_end_ms: 7_776_000_000, p_transfers: [] }), true);

  // Named lists, including the search that used to join wallet_demo_list_hits.
  const list = (await one('wallet_named_create', { p_owner: owner, p_name: 'Fixture list', p_category: 'blacklist' })).id;
  assert.equal(await one('wallet_named_insert', { p_owner: owner, p_list: list, p_fresh: false,
    p_rows: [{ kind: 'wallet_address', value: tron, chain: 'tron', reason: 'Fixture' }] }), 1);
  assert.deepEqual((await call('wallet_named_list_summary', { p_owner: owner })).map(item => [item.name, Number(item.entries)]), [['Fixture list', 1]]);
  const found = await call('wallet_named_search_v2', { p_owner: owner, p_list: list, p_kind: 'wallet_address', p_search: null, p_hash: null, p_offset: 0 });
  assert.deepEqual(found.map(item => [item.value, Number(item.total)]), [[tron, 1]]);
  assert.equal((await one('wallet_named_matches', { p_owner: owner, p_chain: 'tron', p_addresses: `{${tron}}` })).length, 1);

  // Searches and history over everything saved above.
  assert.ok((await call('search_wallet_graph_names', { p_owner: owner, p_kind: 'auto', p_query: 'Fixture', p_offset: 0 })).length >= 1);
  assert.ok((await call('search_wallet_graph_versions', { p_owner: owner, p_kind: 'address', p_query: tron, p_chain: 'tron', p_offset: 0 })).length >= 1);
  assert.ok((await call('search_wallet_workspace', { p_owner: owner, p_kind: 'case', p_query: 'Fixture', p_chain: null, p_offset: 0 })).length >= 1);
  assert.ok((await call('search_wallet_risk_reports', { p_owner: owner, p_chain: 'tron', p_address: watched, p_tx_id: null, p_direction: 'all', p_offset: 0 })).length >= 1);
  assert.ok((await call('list_wallet_analysis_history', { p_owner: owner, p_kind: 'wallet', p_chain: null, p_query: null, p_since: null,
    p_filter: null, p_offset: 0, p_limit: 20 })).length >= 1);

  // Schemes, their versions and runs (wave D1a); then an entry's expiry mark and the archive of a list instead of a deletion.
  const draft = fs.readFileSync(path.join(root, 'src/programs/relay/flows/demo/a1-report-policy.json'), 'utf8');
  const trusted = (await one('wallet_named_create', { p_owner: owner, p_name: 'доверенные', p_category: 'trusted' })).id;
  const flow = (await one('flow_create', { p_owner: owner, p_name: 'Fixture scheme', p_draft: draft })).id;
  assert.equal((await one('flow_save_draft', { p_owner: owner, p_flow: flow, p_rev: 1, p_name: 'Fixture scheme', p_draft: draft })).state, 'saved');
  const released = await one('flow_request_release', { p_owner: owner, p_flow: flow, p_rev: 2,
    p_gates: { checkedAt: generatedAt, problems: 0, tests: ['A-1'] }, p_lists: ['доверенные'] });
  assert.equal(released.state, 'requested');
  assert.equal((await one('flow_decide', { p_owner: owner, p_flow: flow, p_n: 1, p_decision: 'approve', p_note: null })).state, 'live');
  assert.equal((await one('flow_list', { p_owner: owner })).length, 1);
  assert.equal((await one('flow_read', { p_owner: owner, p_flow: flow })).versions.length, 1);
  assert.equal((await one('flow_version', { p_owner: owner, p_flow: flow, p_n: null })).body, draft);
  assert.equal((await one('flow_log_export', { p_owner: owner, p_flow: flow, p_n: 1, p_files: { fileSha256: 'a'.repeat(64) } })).state, 'ok');
  const saved = (await db.query('select id from public.wallet_reports where owner_id = $1 order by created_at limit 1', [owner])).rows[0].id;
  assert.equal((await one('flow_report', { p_owner: owner, p_report: saved })).id, saved);
  assert.deepEqual(await one('flow_list_contains', { p_owner: owner, p_lists: `{${trusted}}`, p_name: 'доверенные', p_chain: 'tron', p_address: tron }),
    { hit: false, listId: trusted });
  assert.equal(Number((await one('flow_subject_history', { p_owner: owner, p_chain: 'tron', p_address: tron })).closedCases), 0);
  const run = randomUUID(), key = `manual:${randomUUID()}`;
  const segment = JSON.stringify({ v: 1, run, seg: 0, key, prev: null, flow: { id: flow, n: 1, sha256: released.sha256 },
    input: { report: { id: saved, chain: 'tron', address: tron }, subject: `wallet:tron:${tron}`, sha256: digest },
    at: { started: generatedAt, finished: generatedAt }, state: 'succeeded', outcome: 'no_action', quality: 'complete', fault: null,
    path: [], trace: [], rows: [], doc: {}, fields: null });
  assert.equal((await one('flow_commit_segment', { p_owner: owner, p_run: run, p_seg: 0, p_flow: flow, p_n: 1, p_body: segment })).state, 'saved');
  assert.equal((await one('flow_run_read', { p_owner: owner, p_run: run, p_with_version: true })).intact, true);
  assert.equal((await one('flow_run_list', { p_owner: owner, p_flow: null, p_before: null, p_limit: 50 })).length, 1);
  assert.deepEqual(await one('flow_named_entries', { p_owner: owner, p_entries: `{${randomUUID()}}` }), []);
  assert.equal((await one('flow_take_offline', { p_owner: owner, p_flow: flow, p_reason: 'Fixture reason' })).state, 'retired');
  assert.equal((await one('flow_archive', { p_owner: owner, p_flow: flow })).state, 'archived');
  assert.equal(await one('wallet_named_expire', { p_owner: owner, p_list: list, p_entry: found[0].id, p_fresh: false }), 'saved');
  assert.equal(await one('wallet_named_archive', { p_owner: owner, p_list: list, p_fresh: false }), 'saved');
  assert.deepEqual((await call('wallet_named_list_summary', { p_owner: owner })).map(item => [item.name, Number(item.entries)]), [['доверенные', 0]]);

  // Daily limits, the shared TronGrid queue and database space (wave S2).
  assert.equal(await one('reserve_budget', { p_pool: 'guest', p_cost: 1, p_subject: 'd'.repeat(64) }), 'ok');
  assert.equal(await one('reserve_budget', { p_pool: 'owner', p_cost: 2, p_subject: '' }), 'ok');
  assert.equal(await one('core_budget_sweep', {}), 0);
  assert.equal(await one('core_source_slot', { p_source: 'tron', p_gap_ms: 340, p_max_wait_ms: 10_000 }), 0);
  assert.equal(await one('core_source_hold', { p_source: 'tron', p_ms: 0 }), 0);
  assert.ok((await call('core_space', {})).some(row => row.part === 'database' && Number(row.bytes) > 0));

  // The market (wave MS1): a file of its header only, the page of uploads and its first line with the sums compared.
  const marketBatch = randomUUID();
  const marketBody = JSON.stringify({ contract: 'market-bundle/1', dataKind: 'synthetic', basis: 'synthetic', venue: 'syn-fixture',
    observedFrom: '2026-11-02T00:00:00Z', observedUntil: '2026-11-03T00:00:00Z',
    counts: { situations: 0, notSelected: { low: 0, below_cut: 0, open_not_settled: 0 }, pairs: [] } }) + '\n';
  assert.equal((await one('import_market_batch', { p_owner: owner, p_id: marketBatch, p_body: marketBody,
    p_sha256: createHash('sha256').update(marketBody).digest('hex'), p_signals: [] })).result, 'imported');
  assert.equal((await one('list_market_batches', { p_owner: owner, p_cursor: null })).rows.length, 1);
  assert.equal((await one('read_market_item', { p_owner: owner, p_batch: marketBatch, p_line: 1 })).matches, true);

  assert.deepEqual([...called].sort(), [...rpcNames()].sort(), 'the fixture calls exactly the functions src/ calls');
  await db.close();
});
