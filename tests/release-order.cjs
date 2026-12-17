/* «Репетиция выкладки»: one database in PGlite goes through the release's migrations in the order the owner applies them
   (docs/RELEASE.ru.md, «2026-12-17 — Nexus: ночной выпуск, порядок выкладки»). The previous release writes before the
   release and again after every adding migration; then the copying and removing migrations run one by one, the journal
   is checked after each, and at the end the new release works. The last test keeps that order for the files themselves. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { createHash, randomUUID } = require('node:crypto');

const root = path.join(__dirname, '..');
const migrations = path.join(root, 'supabase', 'migrations');
/** The last migration in the live database on 17.12 (site eee387c). The four of W0 (20261216120000…140000) were never applied:
    they go first in this release, before the deploy, like the two of S1 and the other adding ones. */
const W0 = '20261203121121_wallet_snapshot_bitcoin_transfer_mentions.sql';
/** The migrations after the deploy, in the order of steps 6–9 of the runbook. */
const CONTRACTING = ['20261217070000_case_header_only.sql', '20261217070100_copy_alerts.sql', '20261217070200_drop_alerts.sql',
  '20261217070300_named_lists_marks.sql'];
const files = () => fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort();
/** The migrations of this release. */
const release = () => files().filter(name => name > W0);
const sha = data => createHash('sha256').update(data).digest('hex');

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
/** Applies migrations as the owner of the database, the way the owner applies them; the site's role comes back after. */
async function apply(db, list) {
  await db.exec('reset role');
  for (const file of list) await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8')).catch(error => { throw new Error(`${file}: ${error.message}`); });
  await db.exec('set role service_role');
}
const rows = async (db, sql, args) => (await db.query(sql, args)).rows;
const one = async (db, sql, args) => Object.values((await rows(db, sql, args))[0])[0];

/** Loads TypeScript of src with its real imports; `stubs` answers package names first (as tests/market-batches.cjs). */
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

const TRON = 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm';
const wallet = index => 'TGroup' + String(index).padStart(4, '0') + 'x'.repeat(24);
/** A complete report of the radar's address, as the previous release saves it. */
const report = score => ({ chain: 'tron', address: TRON, level: score >= 75 ? 'high' : 'low', score, verdict: 'risk', complete: true,
  generatedAt: new Date().toISOString(), evidence: [] });
/** An envelope of contract §6 for the radar (as tests/core-signals.cjs). */
function envelope({ address, severity = 'medium', rule = { code: 'monitor.flag', version: 1 }, reasons = [{ kind: 'flag', code: 'MIXER_EXPOSURE' }] }) {
  const subject = `wallet:tron:${address}`;
  return { v: 1, source: 'monitor', sourceRef: { kind: 'report', id: randomUUID(), sha256: 'a'.repeat(64) },
    kind: reasons.some(reason => reason.kind === 'list') ? 'wallet.listed' : 'wallet.risk_changed', rule, coRules: [], severity, dataKind: 'synthetic',
    subjects: [subject], occurredAt: null, detectedAt: '2026-12-17T00:00:00.000Z', coverage: { state: 'complete', notes: [] },
    dedupeKey: `test:${randomUUID()}`, groupKey: subject, facts: { level: 'medium', score: 40, reasons } };
}

test('release order: the previous release works through every adding migration; the copying and removing ones keep every alert and the journal; the new release works at the end', { timeout: 600_000 }, async () => {
  // a. The database of the release on the site, written through its own SQL as the server role.
  const db = await supabase();
  const owner = await one(db, `insert into auth.users(email) values ('owner@fixture.invalid') returning id`);
  await apply(db, files().filter(name => name <= W0));
  /** The control numbers of docs/RELEASE.ru.md: tables and functions in schema public. */
  const shape = async () => [Number(await one(db, `select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)),
    Number(await one(db, `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`))];
  assert.deepEqual(await shape(), [36, 70], 'the live database on 17.12');
  const verify = async step => assert.equal((await one(db, 'select public.verify_core_audit($1, 1)', [owner])).ok, true, `the journal after ${step}`);

  await one(db, `select public.start_wallet_monitor($1, $2::jsonb, 'digest', 'Exchange deposit')`, [owner, JSON.stringify(report(10))]);
  const monitor = await one(db, 'select id from public.wallet_monitors where owner_id = $1 and address = $2', [owner, TRON]);
  /** One daily check of the previous release's radar: its claim, then its 7-argument finish; returns the event it wrote. */
  const radar = async (changes, score) => {
    const lease = await one(db, `select (now() + interval '10 minutes')::text`);
    await db.query('update public.wallet_monitors set next_check_at = $2, check_lease_until = $2 where id = $1', [monitor, lease]);
    const baseline = await one(db, 'select current_report_id from public.wallet_monitors where id = $1', [monitor]);
    assert.equal(await one(db, `select public.finish_wallet_monitor_scheduled($1, $2, $3::timestamptz, $4::jsonb, 'digest', $5::jsonb, now() + interval '1 day')`,
      [monitor, baseline, lease, JSON.stringify(report(score)), JSON.stringify(changes)]), 1, 'the radar records a change');
    return one(db, `select e.id from public.wallet_monitor_events e join public.wallet_monitors m on m.current_report_id = e.report_id where m.id = $1`, [monitor]);
  };
  const status = (alert, revision, to, reason = null) =>
    one(db, 'select public.set_wallet_monitor_alert_status($1, $2, $3, $4, $5)', [owner, alert, revision, to, reason]);
  const openCase = (alert, title) => one(db, 'select public.open_wallet_monitor_case($1, $2, $3::jsonb)', [owner, alert, JSON.stringify({ title, monitorAlert: { id: alert } })]);
  const oldCommit = (id, base, document) => one(db, 'select public.commit_wallet_case($1, $2, $3, $4::jsonb)', [owner, id, base, JSON.stringify(document)]);
  const oldClose = (id, base) => one(db, `select public.transition_wallet_case($1, $2, $3, 'close')`, [owner, id, base]);
  const listAdd = (list, values) => one(db, 'select public.wallet_named_insert($1, $2, $3::jsonb)',
    [owner, list, JSON.stringify(values.map(value => ({ kind: 'wallet_address', value, chain: 'tron', reason: 'Own counterparty' })))]);
  const listRemove = (list, id) => rows(db, 'delete from public.wallet_named_entries where list_id = $1 and id = $2 and owner_id = $3 returning id', [list, id, owner]);

  // W0's own radar records no rise, so on the site every old alert becomes a journal row; an event with a rise runs the
  // copy's other path, the signal in a task.
  const risen = await radar({ risk: { before: 'low', after: 'high', score: 90, previousScore: 10 }, rise: [{ kind: 'list', code: 'OFAC_SDN_MATCH' }] }, 90);
  const plain = await radar({ transactions: ['a'.repeat(64)] }, 90);
  assert.equal(await status(plain, 0, 'closed', 'Explained by the client'), 'ok');
  const alertCase = await openCase(risen, 'Case of a radar alert');
  const closedCase = randomUUID();
  assert.equal(await oldCommit(closedCase, 0, { title: 'Closed before the night' }), 1);
  assert.equal(await oldClose(closedCase, 1), 'saved');
  const list = await one(db, `insert into public.wallet_named_lists(owner_id, name, category) values ($1, 'Partners', 'trusted') returning id`, [owner]);
  assert.equal(await listAdd(list, [wallet(10), wallet(11)]), 2);

  // b. Every adding migration of the release, in name order (step 3): the previous release writes again, and all of it works.
  await apply(db, release().filter(name => name <= '20261216140000_drop_unused_tables.sql'));
  assert.deepEqual(await shape(), [23, 50], 'after the four of W0');
  await apply(db, release().filter(name => name > '20261216140000_drop_unused_tables.sql' && name < CONTRACTING[0]));
  assert.deepEqual(await shape(), [31, 121], 'after the twelve before the deploy');
  const later = await radar({ rise: [{ kind: 'flag', code: 'MIXER_EXPOSURE' }] }, 95);
  const laterCase = await openCase(later, 'Case of a later radar alert');
  assert.equal(await status(later, 1, 'closed', 'Checked with the exchange'), 'ok');
  assert.equal(await oldCommit(alertCase, 1, { title: 'Case of a radar alert', notes: 'Saved by the previous release', monitorAlert: { id: risen } }), 2);
  assert.equal(await oldClose(alertCase, 2), 'saved');
  assert.equal(await listAdd(list, [wallet(12)]), 1);
  const [first] = await rows(db, 'select id from public.wallet_named_entries where list_id = $1 and value = $2', [list, wallet(10)]);
  assert.deepEqual(await listRemove(list, first.id), [{ id: first.id }]);

  // c. The copying and removing migrations one by one (steps 6–9); the chain of the journal verifies after each.
  assert.deepEqual(release().filter(name => name >= CONTRACTING[0]), CONTRACTING);
  const left = await rows(db, 'select id, closed from public.wallet_cases order by id');
  assert.equal(left.length, 3);
  await apply(db, [CONTRACTING[0]]);
  await verify(CONTRACTING[0]);
  // Every case has the status in which the previous release left it.
  assert.deepEqual((await rows(db, 'select id, status from public.wallet_cases order by id')).map(row => [row.id, row.status]),
    left.map(row => [row.id, row.closed ? 'closed' : 'in_work']));
  const header = async id => (await rows(db, 'select status, disposition from public.wallet_cases where id = $1', [id]))[0];
  assert.deepEqual(await header(closedCase), { status: 'closed', disposition: 'not_recorded' }, 'closed before the night');
  assert.deepEqual(await header(alertCase), { status: 'closed', disposition: 'not_recorded' }, 'closed by the previous release after the adding migrations');
  assert.deepEqual(await header(laterCase), { status: 'in_work', disposition: null });
  const closes = await rows(db, `select object_id, detail from public.core_audit_log where action like 'legacy.%' and object_kind = 'case'`);
  assert.deepEqual(closes.map(row => [row.object_id, JSON.parse(row.detail)]),
    [[alertCase, { source: 'previous_release', version: 3, from: 'in_work', to: 'closed' }]], 'exactly one legacy.close row');

  /** What the copy keeps: every event one signal or one `legacy.alert` row, every status row one `legacy.alert_status` row. */
  const statusRows = () => rows(db, 'select alert_id, revision from public.wallet_monitor_alert_history order by alert_id, revision');
  const copied = async (step, kinds, history) => {
    const signals = new Set((await rows(db, 'select id from public.core_signals')).map(row => row.id));
    const alerts = (await rows(db, `select detail from public.core_audit_log where owner_id = $1 and action = 'legacy.alert'`, [owner]))
      .map(row => JSON.parse(row.detail).alert);
    for (const [id, kind] of Object.entries(kinds)) {
      assert.deepEqual([signals.has(id), alerts.filter(alert => alert === id).length], kind === 'signal' ? [true, 0] : [false, 1], `${step}: ${id}`);
    }
    assert.equal(alerts.length + signals.size, Object.keys(kinds).length, `${step}: nothing else`);
    const marks = await rows(db, `select detail from public.core_audit_log where owner_id = $1 and action = 'legacy.alert_status'`, [owner]);
    assert.deepEqual(marks.map(row => JSON.parse(row.detail)).map(item => `${item.alert} ${item.revision}`).sort(),
      history.map(item => `${item.alert_id} ${item.revision}`).sort(), `${step}: the status rows`);
  };
  const events = { [risen]: 'signal', [plain]: 'journal', [later]: 'signal' };
  assert.deepEqual((await rows(db, 'select id from public.wallet_monitor_events')).map(row => row.id).sort(), Object.keys(events).sort());
  let history = await statusRows();
  assert.equal(history.length, 4, 'a status change, two cases opened from alerts and a close');

  await apply(db, [CONTRACTING[1]]);
  await verify(CONTRACTING[1]);
  await copied(CONTRACTING[1], events, history);
  // The previous release loses the case from an alert and the alert's status; its radar keeps writing, and the removal copies that too.
  await assert.rejects(openCase(plain, 'Opened after the copy'), { code: '42501' });
  await assert.rejects(status(risen, 1, 'closed', 'Explained by the client'), { code: '42501' });
  const after = await radar({ transactions: ['b'.repeat(64)] }, 95);
  events[after] = 'journal';
  history = await statusRows();

  await apply(db, [CONTRACTING[2]]);
  await verify(CONTRACTING[2]);
  await copied(CONTRACTING[2], events, history);
  for (const table of ['wallet_monitor_events', 'wallet_monitor_alert_history']) assert.equal(await one(db, 'select to_regclass($1)::text', [`public.${table}`]), null, table);
  assert.deepEqual((await rows(db, `select p.oid::regprocedure::text as signature from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('set_wallet_monitor_alert_status', 'open_wallet_monitor_case', 'record_wallet_monitor_alert_status',
      'finish_wallet_monitor', 'finish_wallet_monitor_scheduled', 'core_copy_legacy_alerts', 'transition_wallet_case', 'commit_wallet_case')
    order by 1`)).map(row => row.signature), ['commit_wallet_case(uuid,text,uuid,integer,jsonb)',
    'finish_wallet_monitor_scheduled(uuid,uuid,timestamp with time zone,jsonb,text,jsonb,timestamp with time zone,jsonb)'], 'only the new release\'s functions stay');

  await apply(db, [CONTRACTING[3]]);
  await verify(CONTRACTING[3]);
  await assert.rejects(listRemove(list, (await rows(db, 'select id from public.wallet_named_entries where list_id = $1 limit 1', [list]))[0].id), { code: '42501' });
  await assert.rejects(listAdd(list, [wallet(13)]), { code: '42883' }, 'the insert of the previous release is gone');
  assert.equal(Number(await one(db, 'select count(*) from public.wallet_named_entries where list_id = $1', [list])), 2);

  // d. The new release: a rise is stored, a low task closes as «Просмотрено», the market file is one batch.
  const emit = body => one(db, 'select public.emit_signal($1, ($2::jsonb)::text)', [owner, JSON.stringify(body)]);
  assert.equal((await emit(envelope({ address: wallet(1), severity: 'high', rule: { code: 'monitor.list', version: 1 },
    reasons: [{ kind: 'list', code: 'OFAC_SDN_MATCH' }] }))).result, 'stored');
  const low = await emit(envelope({ address: wallet(2), severity: 'low', rule: { code: 'monitor.score', version: 1 }, reasons: [{ kind: 'score', reference: 10, score: 20 }] }));
  assert.equal(low.result, 'stored');
  assert.equal(await one(db, `select public.task_transition($1, $2, 0, 'close', '{"disposition": "reviewed"}'::jsonb)`, [owner, low.task_id]), 'saved');
  // The SQL call of the route api/market with the invented file.
  const pure = sources({ 'server-only': {} });
  const { readBundle } = pure('src/programs/market/import.ts');
  const { bundleSignals } = pure('src/programs/market/signal.ts');
  const bytes = fs.readFileSync(path.join(root, 'data/market/invented.ndjson'));
  const bundle = readBundle(new Uint8Array(bytes), sha(bytes));
  assert.ok(bundle.ok, JSON.stringify(bundle));
  const id = randomUUID();
  const imported = await one(db, 'select public.import_market_batch($1, $2, $3, $4, $5::jsonb)',
    [owner, id, bytes.toString('utf8'), bundle.sha256, JSON.stringify(bundleSignals({ id, sha256: bundle.sha256 }, bundle))]);
  assert.deepEqual(imported, { result: 'imported', batch: id, items: 43, stored: 43, duplicate: 0, tasks: 9, opened: 9 });
  assert.equal(Number(await one(db, 'select count(*) from public.market_batches')), 1);
  await verify('the new release');
  await db.close();
});

test('release order: every migration of the release that runs after the deploy sorts after every adding one, under 202612170700…0799; the runbook names them all in that order', () => {
  assert.ok(files().includes(W0), W0);
  const head = name => fs.readFileSync(path.join(migrations, name), 'utf8').split('\n', 1)[0];
  const afterDeploy = release().filter(name => /the removing one|the copying one|after the deploy/.test(head(name)));
  assert.deepEqual(release().filter(name => /^2026121707\d\d/.test(name)), afterDeploy, 'the names after the deploy are the ones whose header says so');
  const adding = release().filter(name => !afterDeploy.includes(name));
  for (const name of adding) assert.ok(afterDeploy.every(late => name < late), `${name} sorts before every migration after the deploy`);
  assert.deepEqual(afterDeploy, CONTRACTING, 'the rehearsal and docs/RELEASE.ru.md name these four');
  // The owner applies the files one by one from the runbook: it names each file of the release once, in name order.
  const runbook = fs.readFileSync(path.join(root, 'docs', 'RELEASE.ru.md'), 'utf8').split('\n## ')
    .find(section => section.startsWith('2026-12-17 — Nexus: ночной выпуск, порядок выкладки'));
  assert.ok(runbook, 'docs/RELEASE.ru.md has the section of this release');
  assert.deepEqual([...new Set(runbook.match(/\b\d{14}_[a-z_]+\.sql\b/g))], release());
});
