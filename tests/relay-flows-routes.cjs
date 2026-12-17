/* Relay decision engine, wave D1a, through its routes (02-decisions.md «Тесты первыми» 7, 14, 15, 18, 19, 21, 22, 25, 27;
   00-security.md C-05, C-23, C-24, C-25, C-33, C-41). The real ownerRoute, requestOwner and second factor run; only the
   answer of Supabase Auth is a fixture. Each call of the server role runs against PGlite over every migration in its own
   transaction, as PostgREST runs an rpc. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const src = path.join(root, 'src');
const migrations = path.join(root, 'supabase', 'migrations');
const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const A1 = fs.readFileSync(path.join(src, 'programs/relay/flows/demo/a1-report-policy.json'), 'utf8');
const A1_NAME = JSON.parse(A1).name;
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const MAIN = '00000000-0000-4000-8000-0000000000f1', BACKUP = '00000000-0000-4000-8000-0000000000f2';
const TRON = 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm', OTHER = 'TA9pkx4DFxrEw8JZzUtyDrh2uAat1LDuJL';
const LIST = 'доверенные';
const MiB = 1024 * 1024;

const now = () => Math.floor(Date.now() / 1000);
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
/** A token as Supabase Auth issues it; the fixture below plays the part of its signature check. */
const jwt = claims => `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64({ sub: OWNER, role: 'authenticated', ...claims })}.c2lnbmF0dXJl`;
const withCode = secondsAgo => jwt({ aal: 'aal2', amr: [{ method: 'totp', timestamp: now() - secondsAgo }, { method: 'password', timestamp: now() - 86_400 }] });
const FRESH = () => withCode(60);
/** A code entered 16 minutes ago: enough for the owner level (12 hours), too old for a release or a list a live scheme reads. */
const STALE = () => withCode(16 * 60);
const factor = id => ({ id, status: 'verified', factor_type: 'totp', friendly_name: id.slice(-2) });
const OWNER_USER = { id: OWNER, app_metadata: { provider: 'email', role: 'owner', factors: [MAIN, BACKUP] }, factors: [factor(MAIN), factor(BACKUP)] };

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
  await db.query(`insert into auth.users (id, email) values ($1, 'owner@fixture.invalid')`, [OWNER]);
  return db;
}
const rows = async (db, sql, args) => (await db.query(sql, args)).rows;
const one = async (db, sql, args) => Object.values((await rows(db, sql, args))[0])[0];
const journal = db => rows(db, `select action, object_kind, object_id, detail::jsonb as detail from public.core_audit_log where owner_id = $1 order by seq`, [OWNER]);

/** supabase.rpc of the server role: named arguments cast to the function's own types, one transaction per call. */
function client(db, called) {
  const literal = items => `{${items.map(item => `"${String(item).replace(/["\\]/g, '\\$&')}"`).join(',')}}`;
  async function rpc(name, args = {}) {
    called.push(name);
    const keys = Object.keys(args);
    const signatures = await rows(db, `select p.proargnames as names, p.proretset as set,
        array(select format_type(a.t, null) from unnest(p.proargtypes::oid[]) with ordinality a(t, i) order by a.i) as types
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [name]);
    const fits = signatures.find(item => item.names && keys.every(key => item.names.slice(0, item.types.length).includes(key)));
    if (!fits) return { data: null, error: { code: '42883', message: `no function ${name}(${keys})` } };
    const type = key => fits.types[fits.names.indexOf(key)];
    const value = key => {
      const given = args[key];
      if (given === null || given === undefined) return null;
      if (type(key).endsWith('[]')) return literal(given);
      return typeof given === 'object' ? JSON.stringify(given) : given;
    };
    const call = `public.${name}(${keys.map((key, at) => `${key} => $${at + 1}::${type(key)}`).join(', ')})`;
    try {
      const result = await db.transaction(async tx => {
        await tx.exec('set local role service_role');
        return tx.query(fits.set ? `select to_jsonb(r) as value from ${call} r` : `select ${call} as value`, keys.map(value));
      });
      return { data: fits.set ? result.rows.map(row => row.value) : result.rows[0]?.value ?? null, error: null };
    } catch (error) {
      return { data: null, error: { code: error.code, message: error.message } };
    }
  }
  /* The tables read directly, as PostgREST serves them (select with aliases, eq, gt, maybeSingle; values as JSON): the
     public report its snapshot (src/lib/storage/check-snapshots.ts), a case package its case and version
     (src/lib/cases/server.ts, dossier-package.ts). The engine's routes read no table directly: any other table throws. */
  const tables = new Set(['wallet_check_snapshots', 'wallet_cases', 'wallet_case_versions']);
  function from(table) {
    if (!tables.has(table)) throw new Error(`the engine's routes read no table directly (${table})`);
    const where = [], values = [];
    let columns = '*';
    const query = {
      select: list => { columns = list.split(',').map(item => item.replace(/^(\w+):(?!:)(.+)$/, '$2 as $1')).join(', '); return query; },
      eq: (column, value) => { values.push(value); where.push(`${column} = $${values.length}`); return query; },
      gt: (column, value) => { values.push(value); where.push(`${column} > $${values.length}`); return query; },
      maybeSingle: async () => {
        called.push(`from:${table}`);
        const result = await db.transaction(async tx => {
          await tx.exec('set local role service_role');
          return tx.query(`select to_jsonb(r) as value from (select ${columns} from public.${table} where ${where.join(' and ')}) r`, values);
        });
        return { data: result.rows[0]?.value ?? null, error: null };
      },
    };
    return query;
  }
  return {
    rpc,
    from,
    auth: { getUser: async token => token.endsWith('.c2lnbmF0dXJl') ? { data: { user: OWNER_USER }, error: null }
      : { data: { user: null }, error: { status: 403, code: 'session_not_found' } } },
  };
}

/** The route modules of the engine and of personal lists over this database. */
function site(db) {
  Object.assign(process.env, { SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'fixture-secret', SUPABASE_PUBLISHABLE_KEY: 'fixture-public' });
  const called = [];
  const stubs = { 'server-only': {}, '@supabase/supabase-js': { createClient: () => client(db, called) } };
  const modules = new Map();
  function resolve(file) {
    const target = [file, file + '.ts', file + '.tsx', path.join(file, 'index.ts')].find(item => fs.existsSync(item) && fs.statSync(item).isFile());
    if (!target) throw new Error(`no module ${file}`);
    if (modules.has(target)) return modules.get(target);
    if (target.endsWith('.json')) return modules.set(target, JSON.parse(fs.readFileSync(target, 'utf8'))).get(target);
    const fixture = { exports: {} };
    const { outputText } = ts.transpileModule(fs.readFileSync(target, 'utf8'), { fileName: target,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    new Function('require', 'module', 'exports', outputText)(name => {
      if (Object.hasOwn(stubs, name)) return stubs[name];
      if (name.startsWith('@/')) return resolve(path.join(src, name.slice(2)));
      if (name.startsWith('.')) return resolve(path.resolve(path.dirname(target), name));
      return require(name);
    }, fixture, fixture.exports);
    modules.set(target, fixture.exports);
    return fixture.exports;
  }
  const routes = { flows: resolve(path.join(src, 'app/api/flows/route')), runs: resolve(path.join(src, 'app/api/runs/route')),
    lists: resolve(path.join(src, 'app/api/lists/named/route')) };
  const paths = { flows: '/api/flows', runs: '/api/runs', lists: '/api/lists/named' };
  async function send(route, method, token, query, body) {
    const headers = { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) };
    const request = new Request(`https://wallet.example${paths[route]}${query ? `?${new URLSearchParams(query)}` : ''}`,
      { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const reply = await routes[route][method](request);
    const text = await reply.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* a file */ }
    return { status: reply.status, json, text, headers: reply.headers };
  }
  return {
    called,
    load: file => resolve(path.join(src, file)),
    get: (route, token, query) => send(route, 'GET', token, query),
    post: (route, token, body) => send(route, 'POST', token, undefined, body),
  };
}

/** A saved report of the owner; `extra` goes into its JSON. */
async function savedReport(db, address = TRON, extra = {}) {
  return one(db, `insert into public.wallet_reports (owner_id, chain, address, report, digest, generated_at)
    values ($1, 'tron', $2, $3::jsonb, 'fixture', now()) returning id`, [OWNER, address, JSON.stringify({ score: 12, verdict: 'low', level: 'low',
    flags: [{ code: 'young', severity: 'low' }], counterparties: [{ address: OTHER }], complete: true, generatedAt: '2026-12-01T03:00:00.000Z', ...extra })]);
}

/** «доверенные», scheme A1 from its file, and its release with fresh codes: version 1 is live with approval self. */
async function liveA1(app) {
  const list = await app.post('lists', FRESH(), { action: 'create', name: LIST, category: 'trusted' });
  assert.equal(list.status, 200, list.text);
  const created = await app.post('flows', FRESH(), { action: 'create', file: A1 });
  assert.equal(created.status, 200, created.text);
  const requested = await app.post('flows', FRESH(), { action: 'request', id: created.json.id, rev: 1 });
  assert.equal(requested.status, 200, requested.text);
  const approved = await app.post('flows', FRESH(), { action: 'approve', id: created.json.id, n: 1 });
  assert.deepEqual([approved.status, approved.json], [200, { n: 1, approval: 'self', replaced: null }]);
  return { flow: created.json.id, list: list.json.id, sha256: requested.json.sha256 };
}

test('engine 18: a release step or an export with a code older than 15 minutes is refused with fresh_second_factor and writes nothing (C-05)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const app = site(db);
  await app.post('lists', STALE(), { action: 'create', name: LIST, category: 'trusted' });
  const created = await app.post('flows', STALE(), { action: 'create', file: A1 });
  assert.equal(created.status, 200, 'a draft takes the owner level');
  const flow = created.json.id;
  const refused = { error: 'fresh_second_factor' };
  const request = await app.post('flows', STALE(), { action: 'request', id: flow, rev: 1 });
  assert.deepEqual([request.status, request.json], [401, refused]);
  assert.equal(await one(db, 'select count(*)::int from public.flow_versions'), 0);
  assert.equal((await app.post('flows', FRESH(), { action: 'request', id: flow, rev: 1 })).status, 200);
  for (const body of [{ action: 'approve', id: flow, n: 1 }, { action: 'reject', id: flow, n: 1, note: 'Нет теста' }]) {
    const answer = await app.post('flows', STALE(), body);
    assert.deepEqual([answer.status, answer.json], [401, refused], body.action);
  }
  assert.equal(await one(db, `select state from public.flow_versions where flow_id = $1`, [flow]), 'requested');
  assert.equal((await app.post('flows', FRESH(), { action: 'approve', id: flow, n: 1 })).status, 200);
  const exported = await app.get('flows', STALE(), { export: 'flow', id: flow });
  assert.deepEqual([exported.status, exported.json], [401, refused]);
  assert.deepEqual((await journal(db)).map(row => row.action), ['list.change', 'flow.request', 'flow.approve']);
  // The route list says the same (C-05): request, approve, reject and the export of a scheme take the fresh code.
  const manifest = fs.readFileSync(path.join(src, 'app/routes.manifest.ts'), 'utf8');
  for (const action of ['request', 'approve', 'reject', 'export']) {
    assert.match(manifest, new RegExp(`path: "/api/flows", layer: "relay", method: "(GET|POST)", action: "${action}", access: "fresh"`), action);
  }
  await db.close();
});

test('engine 19: request and approve by one person give approval self; the run view and both languages of the export say «одобрено автором»; the export row comes after the file', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const app = site(db);
  const { flow, sha256 } = await liveA1(app);
  assert.equal(sha256, sha(A1));
  const versions = (await app.get('flows', FRESH(), { id: flow })).json.flow.versions;
  assert.deepEqual(versions.map(item => [item.n, item.state, item.approval]), [[1, 'live', 'self']]);
  // A run on a saved report: its view names the approval.
  const report = await savedReport(db);
  const key = randomUUID();
  const started = await app.post('runs', FRESH(), { action: 'start', flow, report, key });
  assert.equal(started.status, 200, started.text);
  assert.deepEqual(await app.post('runs', FRESH(), { action: 'start', flow, report, key }).then(item => item.json),
    { run: started.json.run, state: null, repeated: true }, 'the same key returns the first run');
  const view = (await app.get('runs', FRESH(), { id: started.json.run })).json.run;
  assert.deepEqual([view.intact, view.flow.approval, view.flow.n, view.flow.sha256], [true, 'self', 1, sha(A1)]);
  // The page of the scheme and the page of the run, from these very answers, name the approval in both languages.
  const { renderToStaticMarkup } = require('react-dom/server');
  const { jsx } = require('react/jsx-runtime');
  const { VersionTable, RunSummary } = app.load('programs/relay/flows/views.tsx');
  for (const [lang, state, word, label] of [['ru', 'Работает', 'версия', 'одобрено автором'], ['en', 'Live', 'version', 'approved by the author']]) {
    const table = renderToStaticMarkup(jsx(VersionTable, { versions, lang }));
    assert.ok(table.includes(`${state} · ${label}`), table);
    const summary = renderToStaticMarkup(jsx(RunSummary, { view, lang }));
    assert.ok(summary.includes(`${A1_NAME} · ${word} 1 · ${label}`), summary);
  }
  // The file: the stored text exactly, then the release with the approval in the language asked for.
  for (const [lang, label] of [['ru', 'одобрено автором'], ['en', 'approved by the author']]) {
    const before = (await journal(db)).length;
    const file = await app.get('flows', FRESH(), { export: 'flow', id: flow, lang });
    assert.equal(file.status, 200, file.text);
    assert.match(file.headers.get('content-disposition'), /^attachment; filename="flow-[0-9a-f]{8}-v1\.json"$/);
    assert.equal(file.text.startsWith(`{"flow":${A1},\n"release":`), true);
    const { release } = JSON.parse(file.text);
    assert.deepEqual([release.name, release.n, release.sha256, release.state, release.approval, release.approvalLabel],
      [A1_NAME, 1, sha(A1), 'live', 'self', label]);
    assert.equal(Object.hasOwn(release, 'journal'), false, 'the file names no journal row: its row is written after it');
    const rows = (await journal(db)).slice(before);
    assert.deepEqual(rows.map(row => [row.action, row.object_id, row.detail]), [['flow.export', flow, { n: 1, sha256: sha(A1), fileSha256: sha(file.text) }]]);
  }
  // The exported file is a scheme file again: after the scheme is taken offline and archived, it imports as a new draft.
  const file = (await app.get('flows', FRESH(), { export: 'flow', id: flow })).text;
  assert.deepEqual((await app.post('flows', STALE(), { action: 'take_offline', id: flow, reason: 'Конец проверки' })).json, { n: 1 });
  // A reason with a control character is refused before anything runs (as transition_case, C1 review F8).
  assert.equal((await app.post('flows', FRESH(), { action: 'take_offline', id: flow, reason: 'Причина\u0007' })).status, 400);
  assert.deepEqual((await app.post('flows', FRESH(), { action: 'archive', id: flow })).json, { versions: 1 });
  const imported = await app.post('flows', FRESH(), { action: 'create', file });
  assert.equal(imported.status, 200, imported.text);
  assert.deepEqual(JSON.parse((await app.get('flows', FRESH(), { id: imported.json.id })).json.flow.draft), JSON.parse(A1));
  // A version whose text no longer gives its sum is not given out, and the refusal leaves its own row.
  await db.exec('alter table public.flow_versions drop constraint flow_versions_sha256_check; set session_replication_role = replica');
  await db.query('update public.flow_versions set body = $1 where flow_id = $2', [A1.replace('"70"', '"7"'), flow]);
  await db.exec('set session_replication_role = origin');
  const before = (await journal(db)).filter(row => row.action === 'flow.export').length;
  const refused = await app.get('flows', FRESH(), { export: 'flow', id: flow, n: '1' });
  assert.deepEqual([refused.status, refused.json], [409, { error: 'evidence_mismatch' }]);
  assert.equal((await journal(db)).at(-1).action, 'evidence.mismatch');
  assert.equal((await journal(db)).filter(row => row.action === 'flow.export').length, before);
  await db.close();
});

test('engine 22: personal labels and list notes never reach the segment, its journal row or the run view (C-33)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const app = site(db);
  // Traps: the note of the entry the scheme reads, another list's name and note, a personal label, the report's own
  // personal matches and the title of a flag.
  const trusted = (await app.post('lists', FRESH(), { action: 'create', name: LIST, category: 'trusted' })).json.id;
  assert.equal((await app.post('lists', FRESH(), { action: 'add', list: trusted, entry: { value: TRON, reason: 'TRAP-REASON-1' } })).status, 200);
  const other = (await app.post('lists', FRESH(), { action: 'create', name: 'TRAP-LIST-2', category: 'custom' })).json.id;
  assert.equal((await app.post('lists', FRESH(), { action: 'add', list: other, entry: { value: TRON, reason: 'TRAP-REASON-2' } })).status, 200);
  await db.query(`insert into public.wallet_personal_addresses (owner_id, chain, address, category, label, reason) values ($1, 'tron', $2, 'trusted', 'TRAP-LABEL-3', 'TRAP-REASON-3')`, [OWNER, TRON]);
  const report = await savedReport(db, TRON, { personalMatches: [{ label: 'TRAP-MATCH-4' }], flags: [{ code: 'young', severity: 'low', title: 'TRAP-TITLE-5' }] });
  const created = await app.post('flows', FRESH(), { action: 'create', file: A1 });
  await app.post('flows', FRESH(), { action: 'request', id: created.json.id, rev: 1 });
  await app.post('flows', FRESH(), { action: 'approve', id: created.json.id, n: 1 });
  const started = await app.post('runs', FRESH(), { action: 'start', flow: created.json.id, report, key: randomUUID() });
  assert.equal(started.status, 200, started.text);
  const [stored] = await rows(db, 'select body from public.flow_runs where run_id = $1', [started.json.run]);
  assert.doesNotMatch(stored.body, /TRAP/);
  const body = JSON.parse(stored.body);
  assert.deepEqual(Object.keys(body.doc.trusted).sort(), ['entryId', 'hit', 'listId']);
  assert.equal(body.doc.trusted.hit, true);
  assert.doesNotMatch(JSON.stringify(await journal(db)), /TRAP/);
  const view = await app.get('runs', FRESH(), { id: started.json.run });
  assert.doesNotMatch(view.text, /TRAP/);
  assert.deepEqual(view.json.run.entries.map(item => [item.entryId, item.listName]), [[body.doc.trusted.entryId, LIST]]);
  await db.close();
});

test('review F1: a run that saw another open case of its wallet keeps only that one is open; runs.json and the package of a case citing the run hold no id of that case', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const app = site(db);
  const commit = (id, document) => db.transaction(async tx => {
    await tx.exec('set local role service_role');
    return (await tx.query(`select public.commit_wallet_case($1, 'owner', $2, 0, $3::jsonb) as v`, [OWNER, id, JSON.stringify(document)])).rows[0].v;
  });
  // An open case of the owner names the wallet the scheme runs on.
  const other = randomUUID();
  assert.equal(await commit(other, { title: 'Другой кейс', addresses: [{ address: TRON, chain: 'tron' }], snapshots: [] }), 1);
  const { flow } = await liveA1(app);
  const started = await app.post('runs', FRESH(), { action: 'start', flow, report: await savedReport(db), key: randomUUID() });
  assert.equal(started.status, 200, started.text);
  const { run } = started.json;
  const [stored] = await rows(db, 'select body from public.flow_runs where run_id = $1', [run]);
  assert.deepEqual(JSON.parse(stored.body).doc.past, { openCase: true, closedCases: '0' });
  assert.equal(stored.body.includes(other), false, 'the segment text names no other case');
  // A second case cites the run, as «Добавить в кейс» saves it; its package carries the exact segment text in runs.json.
  const item = await app.load('core/evidence/run-server.ts').runEvidence(OWNER, run);
  assert.equal(item.id, run);
  const cited = randomUUID();
  assert.equal(await commit(cited, { title: 'Кейс с запуском', addresses: [], snapshots: [], evidence: [item] }), 1);
  const view = await app.load('lib/cases/server.ts').readCase(OWNER, cited, 1, false);
  const { caseDecision, caseHeader } = app.load('core/cases/decision.ts');
  const dossier = app.load('lib/cases/dossier.ts').buildDossier(view, [], caseDecision(caseHeader(view.item)));
  const { createCasePackage, readPackageProof } = app.load('lib/cases/dossier-package.ts');
  const pkg = createCasePackage(view, dossier, new Uint8Array(Buffer.from('%PDF-fixture')), 'en', await readPackageProof(OWNER, view));
  const files = require('fflate').unzipSync(new Uint8Array(pkg.bytes));
  const proof = JSON.parse(Buffer.from(files['runs.json']).toString());
  assert.deepEqual(proof.runs.map(entry => [entry.id, entry.segments.map(segment => segment.text)]), [[run, [stored.body]]]);
  assert.deepEqual(JSON.parse(proof.runs[0].segments[0].text).doc.past, { openCase: true, closedCases: '0' });
  for (const [name, bytes] of Object.entries(files)) assert.equal(Buffer.from(bytes).toString().includes(other), false, name);
  assert.equal(Buffer.from(pkg.bytes).toString('latin1').includes(other), false, 'the ZIP');
  await db.close();
});

test('engine 25: a list a live scheme reads takes the fresh code; each write is one list.change row; «remove» and «delete» leave marked rows; the old run still names its entry (C-41)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const app = site(db);
  const { flow, list } = await liveA1(app);
  const changes = async () => (await journal(db)).filter(row => row.action === 'list.change').length;
  const entries = () => one(db, 'select count(*)::int from public.wallet_named_entries');
  const add = (token, value, target = list) => app.post('lists', token, { action: 'add', list: target, entry: { value, reason: 'Свой кошелёк' } });
  const start = await changes();
  assert.deepEqual(await add(STALE(), TRON).then(item => [item.status, item.json]), [401, { error: 'fresh_second_factor' }]);
  assert.deepEqual([await entries(), await changes()], [0, start]);
  assert.deepEqual(await add(FRESH(), TRON).then(item => [item.status, item.json]), [200, { added: 1, duplicates: 0 }]);
  assert.equal(await changes(), start + 1);
  const report = await savedReport(db);
  const first = (await app.post('runs', FRESH(), { action: 'start', flow, report, key: randomUUID() })).json.run;
  const entry = JSON.parse((await rows(db, 'select body from public.flow_runs where run_id = $1', [first]))[0].body).doc.trusted.entryId;
  assert.ok(entry);
  // «Remove»: the row stays with yesterday as its expiry mark, and list.contains no longer finds it.
  assert.equal((await app.post('lists', STALE(), { action: 'remove', list, id: entry })).status, 401);
  assert.deepEqual(await app.post('lists', FRESH(), { action: 'remove', list, id: entry }).then(item => [item.status, item.json]), [200, { id: entry }]);
  assert.equal(await changes(), start + 2);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  assert.equal(await one(db, 'select valid_until::text from public.wallet_named_entries where id = $1', [entry]), yesterday);
  const second = (await app.post('runs', FRESH(), { action: 'start', flow, report, key: randomUUID() })).json.run;
  assert.equal(JSON.parse((await rows(db, 'select body from public.flow_runs where run_id = $1', [second]))[0].body).doc.trusted.hit, false);
  const old = (await app.get('runs', FRESH(), { id: first })).json.run;
  assert.deepEqual(old.entries.map(item => [item.entryId, item.listName, item.validUntil]), [[entry, LIST, yesterday]]);
  // The run page shows an entry as the list holds it today. Added again, the address brings the same entry back, so the
  // page of the old run says «на сегодня», not the state the run saw (review F4).
  const { renderToStaticMarkup } = require('react-dom/server');
  const { jsx } = require('react/jsx-runtime');
  const { RunEntries } = app.load('programs/relay/flows/views.tsx');
  const shown = (view, lang) => renderToStaticMarkup(jsx(RunEntries, { view, lang }));
  assert.ok(shown(old, 'ru').includes('на сегодня: срок закончился'), shown(old, 'ru'));
  assert.equal((await add(FRESH(), TRON)).status, 200);
  const revived = (await app.get('runs', FRESH(), { id: first })).json.run;
  assert.deepEqual(revived.entries.map(item => [item.entryId, item.validUntil]), [[entry, null]]);
  for (const [lang, note, state] of [['ru', 'Состояние на сегодня, а не на время запуска', 'на сегодня: действует'],
    ['en', 'Their state as of today, not at the time of the run', 'as of today: valid']]) {
    const page = shown(revived, lang);
    assert.ok(page.includes(note) && page.includes(state), page);
  }
  assert.equal(JSON.parse((await rows(db, 'select body from public.flow_runs where run_id = $1', [first]))[0].body).doc.trusted.hit, true,
    'the run itself keeps what it read');
  // «Delete» archives the list: every row stays.
  assert.equal((await app.post('lists', STALE(), { action: 'delete', list })).status, 401);
  assert.equal((await app.post('lists', FRESH(), { action: 'delete', list })).status, 200);
  assert.deepEqual([await entries(), await one(db, 'select count(*)::int from public.wallet_named_lists')], [1, 1]);
  assert.equal(await changes(), start + 4);
  // A list no live scheme reads keeps the owner level.
  const spare = (await app.post('lists', STALE(), { action: 'create', name: 'Прочие', category: 'custom' })).json.id;
  assert.deepEqual(await add(STALE(), OTHER, spare).then(item => [item.status, item.json]), [200, { added: 1, duplicates: 0 }]);
  await db.close();
});

test('engine 14, 15: the route answers 429 at the cap of the pool flows and 409 at the space of «Схемы»; no run is written (C-12, C-39)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const app = site(db);
  const { flow } = await liveA1(app);
  const report = await savedReport(db);
  const today = `(now() at time zone 'utc')::date`;
  assert.equal((await app.post('runs', FRESH(), { action: 'start', flow, report, key: randomUUID() })).status, 200);
  await db.query(`update public.core_budget set used = cap where pool = 'flows' and day = ${today}`);
  const full = await app.post('runs', FRESH(), { action: 'start', flow, report, key: randomUUID() });
  assert.deepEqual([full.status, full.json], [429, { error: 'flow_daily_limit' }]);
  await db.query(`update public.core_budget set used = 0 where pool = 'flows' and day = ${today}`);
  const original = await one(db, `select pg_get_functiondef('public.core_space_caps()'::regprocedure)`);
  await db.exec(`create or replace function public.core_space_caps() returns table(part text, cap bigint) language sql stable set search_path = '' as $$
    values ('database', ${400 * MiB}::bigint), ('reserve', ${450 * MiB}::bigint), ('guest_copies', ${60 * MiB}::bigint), ('cases', ${100 * MiB}::bigint),
      ('cases_day', ${20 * MiB}::bigint), ('audit', ${20 * MiB}::bigint), ('signals', ${30 * MiB}::bigint), ('flows', 1::bigint),
      ('other', ${60 * MiB}::bigint) $$;`);
  const space = await app.post('runs', FRESH(), { action: 'start', flow, report, key: randomUUID() });
  assert.deepEqual([space.status, space.json], [409, { error: 'flow_storage_limit' }]);
  assert.equal(await one(db, 'select count(*)::int from public.flow_runs'), 1);
  await db.exec(original);
  // The daily cap of the journal counts every row of the owner: a run past it is refused with its own answer.
  await db.exec(`set session_replication_role = replica`);
  await db.query(`insert into public.core_audit_log (owner_id, seq, at, actor_kind, actor_id, action, object_kind, object_id, detail, detail_sha256, prev_hash, hash)
    select $1, 100 + g, now(), 'owner', $1, 'flow.export', 'flow', $2, '{}', repeat('0', 64), repeat('0', 64), repeat('0', 64) from generate_series(1, 2000) g`, [OWNER, flow]);
  await db.exec(`set session_replication_role = origin`);
  const capped = await app.post('runs', FRESH(), { action: 'start', flow, report, key: randomUUID() });
  assert.deepEqual([capped.status, capped.json], [429, { error: 'audit_daily_limit' }]);
  assert.equal(await one(db, 'select count(*)::int from public.flow_runs'), 1);
  await db.close();
});

test('engine 7: «Проверить на отчёте» through the route changes no row but the owner pool, and calls no write function (C-24)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const app = site(db);
  await app.post('lists', FRESH(), { action: 'create', name: LIST, category: 'trusted' });
  const created = await app.post('flows', FRESH(), { action: 'create', file: A1 });
  const report = await savedReport(db);
  const tables = (await rows(db, `select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'auth') and c.relkind = 'r' and c.relname <> 'core_budget' order by 1, 2`));
  const snapshot = async () => Promise.all(tables.map(async ({ schema, name }) =>
    `${name}:${await one(db, `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from ${schema}.${name} t`)}`));
  const before = await snapshot();
  app.called.length = 0;
  const tested = await app.post('flows', FRESH(), { action: 'test', draft: A1, report });
  assert.equal(tested.status, 200, tested.text);
  assert.ok(tested.json.plan.outcome);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual([...new Set(app.called)].sort(), ['flow_list_contains', 'flow_report', 'flow_subject_history', 'reserve_budget']);
  const dry = fs.readFileSync(path.join(src, 'programs/relay/runs/dry-run.ts'), 'utf8');
  assert.doesNotMatch(dry, /run-live|commitSegment|flow_commit_segment/);
  assert.equal(created.status, 200);
  await db.close();
});

test('engine 1 (review F2): a dry run of a draft that loops through a lookup step asks the database 20 times, not until the step limit, and ends in `limit` (C-13)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const app = site(db);
  const report = await savedReport(db);
  // Release refuses the loop; «Проверить» runs any draft that parses. Five named queries on each pass.
  const calls = Array.from({ length: 5 }, (_, i) => ({ as: `h${i}`, lookup: 'subject.history', args: { subject: { ref: 'input.subject' } }, onError: 'unknown' }));
  const loop = { v: 1, name: 'Петля', trigger: { type: 'manual', subject: 'report' },
    steps: [{ id: 'a1', type: 'start', name: 'Старт' }, { id: 'a2', type: 'lookup', name: 'История', config: { calls } }],
    edges: [{ from: 'a1', port: 'next', to: 'a2' }, { from: 'a2', port: 'next', to: 'a2' }] };
  app.called.length = 0;
  const tested = await app.post('flows', FRESH(), { action: 'test', draft: JSON.stringify(loop), report });
  assert.equal(tested.status, 200, tested.text);
  const { plan } = tested.json;
  assert.deepEqual([plan.state, plan.outcome, plan.fault.code, plan.fault.step], ['limit', null, 'limit', 'a2']);
  assert.equal(app.called.filter(name => name === 'flow_subject_history').length, 20);
  assert.equal(await one(db, `select coalesce(sum(used), 0)::int from public.core_budget where pool = 'owner'`), 1, 'one unit of the owner pool');
  await db.close();
});

test('engine 21: nothing outside the core and Relay names a table, function or route of the engine, so the public report cannot read what a run writes (C-25)', () => {
  const allowed = ['src/core/', 'src/lib/cases/', 'src/programs/relay/', 'src/app/api/flows/', 'src/app/api/runs/',
    'src/app/[lang]/(workspace)/flows/', 'src/app/[lang]/(workspace)/runs/', 'src/app/routes.manifest.ts'];
  const engine = /\bflow_(?:defs|versions|runs|list|read|version|create|save_draft|request_release|decide|take_offline|archive|log_export|commit_segment|run_read|run_list|report|list_contains|subject_history|named_entries)\b|\/api\/(?:flows|runs)\b/;
  const found = [];
  const walk = dir => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) walk(file);
      else if (/\.(ts|tsx)$/.test(item.name)) {
        const relative = path.relative(root, file).split(path.sep).join('/');
        if (!allowed.some(prefix => relative.startsWith(prefix)) && engine.test(fs.readFileSync(file, 'utf8'))) found.push(relative);
      }
    }
  };
  walk(src);
  assert.deepEqual(found, []);
});

test('engine 21 (review F5): the public PDF, XLSX and JSON of a check are the same bytes before and after a live A1 run on its address (C-25)', { timeout: 300_000 }, async t => {
  const db = await migrated();
  const app = site(db);
  // A public check of TRON, stored as the check stores it: the text, its sum and an expiry (src/lib/storage/check-snapshots.ts).
  const id = randomUUID();
  const time = Date.parse('2026-11-28T00:00:00Z');
  const evidence = Array.from({ length: 3 }, (_, i) => ({ txId: String(i + 1).repeat(64), timestamp: time + 3_600_000 * i, direction: 'incoming',
    amount: 2, asset: 'USDT', from: [OTHER], to: [TRON], attribution: 'direct' }));
  const payload = JSON.stringify({ id, chain: 'tron', address: TRON, score: 12, level: 'low', verdict: 'clean', methodologyVersion: 'tron-v2',
    complete: true, generatedAt: '2026-12-01T03:00:00.000Z', flags: [{ code: 'SERVICE_MATCH', source: 'services', severity: 'info', params: { name: 'Fixture label' } }],
    facts: { transfersAnalyzed: 3, windowFrom: time, windowTo: evidence.at(-1).timestamp, windowTruncated: false, historyStatus: 'checked', usdtIn: 6, usdtOut: 0 },
    counterparties: [{ address: OTHER, inUsdt: 6, outUsdt: 0, txCount: 3, firstSeen: time, lastSeen: evidence.at(-1).timestamp, flags: [] }],
    sources: [{ id: 'ofac_sdn', status: 'checked', note: { kind: 'ofac', publishDate: '2026-11-27', count: 50 } },
      { id: 'onchain', status: 'checked', note: { kind: 'transfers', count: 3, truncated: false, from: time, to: evidence.at(-1).timestamp } }],
    evidence });
  await db.query(`insert into public.wallet_check_snapshots (id, payload, digest, expires_at) values ($1, $2, $3, now() + interval '7 days')`, [id, payload, sha(payload)]);
  const routes = { pdf: app.load('app/[lang]/(report)/report/[id]/pdf/route.ts'), xlsx: app.load('app/[lang]/(report)/report/[id]/xlsx/route.ts') };
  const { readCheckSnapshot } = app.load('lib/storage/check-snapshots.ts');
  // Each format in both languages, at one fixed time: a file that prints its time gives the same bytes only then.
  const fixed = Date.now();
  async function render() {
    app.called.length = 0;
    t.mock.timers.enable({ apis: ['Date'], now: fixed });
    try {
      const files = {};
      for (const lang of ['ru', 'en']) {
        for (const [format, route] of Object.entries(routes)) {
          const reply = await route.GET(new Request(`https://wallet.example/${lang}/report/${id}/${format}`), { params: Promise.resolve({ id, lang }) });
          assert.equal(reply.status, 200, `${format} ${lang}`);
          files[`${format} ${lang}`] = Buffer.from(await reply.arrayBuffer());
        }
      }
      files.json = Buffer.from(JSON.stringify(await readCheckSnapshot(id)));
      // The public report reads its snapshot and nothing else: no function of the engine, no table of a run.
      assert.deepEqual([...new Set(app.called)], ['from:wallet_check_snapshots']);
      return files;
    } finally {
      t.mock.timers.reset();
    }
  }
  const before = await render();
  assert.equal(before['pdf ru'].subarray(0, 5).toString(), '%PDF-');
  assert.equal(JSON.parse(before.json).report.address, TRON);
  // A1 goes live with TRON in «доверенные» and runs on a saved report of the same address.
  const { flow, list } = await liveA1(app);
  assert.equal((await app.post('lists', FRESH(), { action: 'add', list, entry: { value: TRON, reason: 'Свой кошелёк' } })).status, 200);
  const started = await app.post('runs', FRESH(), { action: 'start', flow, report: await savedReport(db), key: randomUUID() });
  assert.equal(started.status, 200, started.text);
  assert.equal(JSON.parse((await rows(db, 'select body from public.flow_runs where run_id = $1', [started.json.run]))[0].body).doc.trusted.hit, true);
  const after = await render();
  assert.deepEqual(Object.keys(after), Object.keys(before));
  for (const [name, bytes] of Object.entries(before)) assert.ok(after[name].equals(bytes), `${name}: the same bytes`);
  await db.close();
});

test('engine 27: no code of the site writes to Supabase Auth user data; the personal risk profile is gone (C-25)', () => {
  const files = [];
  const walk = dir => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) walk(file);
      else if (/\.(ts|tsx)$/.test(item.name)) files.push(file);
    }
  };
  walk(src);
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /\.updateUser\(|\/auth\/v1\/user|user_metadata|data:\s*\{\s*riskProfile/, path.relative(root, file));
  }
  for (const gone of ['src/lib/risk/personal-profile.ts', 'src/components/SnapshotRiskProfile.tsx']) {
    assert.equal(fs.existsSync(path.join(root, gone)), false, gone);
  }
});
