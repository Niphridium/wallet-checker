/* The one list of route handlers and their access levels: src/app/routes.manifest.ts (00-security.md, C-05 and C-06).
   Security tests 13 and 17 of 01-core-cases.md: every route.ts uses the wrapper or is listed as public; file downloads and
   imports need a fresh code, the PDF does not. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
function load(file) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(require, fixture, fixture.exports);
  return fixture.exports;
}
const { ROUTES, routeAccess } = load('src/app/routes.manifest.ts');

/** Every route.ts under src/app: its URL path (route groups dropped), source and exported HTTP methods. */
function routeFiles() {
  const found = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name === 'route.ts') {
        const segments = path.relative(path.join(root, 'src/app'), dir).split(path.sep).filter(part => !/^\(.*\)$/.test(part));
        const text = fs.readFileSync(file, 'utf8');
        const methods = new Set([...text.matchAll(/export (?:async )?(?:function|const) (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map(match => match[1]));
        for (const list of text.matchAll(/export \{([^}]*)\}/g)) {
          for (const name of list[1].matchAll(/\bas (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)) methods.add(name[1]);
        }
        found.push({ file: path.relative(root, file), path: '/' + segments.join('/'), text, methods: [...methods].sort() });
      }
    }
  };
  walk(path.join(root, 'src/app'));
  return found;
}
const files = routeFiles();
const rowsOf = (route, method) => ROUTES.filter(row => row.path === route && (!method || row.method === method));
const signed = row => row.access === 'owner' || row.access === 'fresh';

test('every exported handler has rows in the list, and every row has its handler', () => {
  assert.ok(files.length >= 40);
  for (const { file, path: route, methods } of files) {
    assert.ok(methods.length, `${file} exports no handler`);
    for (const method of methods) assert.ok(rowsOf(route, method).length, `${file}: ${method} ${route} is missing from src/app/routes.manifest.ts`);
  }
  for (const row of ROUTES) {
    const file = files.find(entry => entry.path === row.path);
    assert.ok(file?.methods.includes(row.method), `${row.method} ${row.path} is listed but no route.ts exports it`);
    assert.ok(['public', 'cron', 'owner', 'fresh'].includes(row.access), `${row.method} ${row.path}: unknown level ${row.access}`);
  }
  const keys = ROUTES.map(row => `${row.method} ${row.path} ${row.action ?? ''}`);
  assert.deepEqual(keys.filter((key, i) => keys.indexOf(key) !== i), [], 'rows repeat');
  for (const route of new Set(ROUTES.map(row => row.path))) {
    for (const method of new Set(rowsOf(route).map(row => row.method))) {
      const rows = rowsOf(route, method);
      assert.ok(rows.length === 1 || rows.every(row => row.action), `${method} ${route}: several rows need an action each`);
      assert.ok(rows.every(row => signed(row)) || rows.length === 1, `${method} ${route}: public and cron rows have no actions`);
    }
  }
});

test('handlers without sign-in are exactly the seven public ones; the scheduler routes check its secret', () => {
  const open = ROUTES.filter(row => row.access === 'public').map(row => `${row.method} ${row.path}`).sort();
  assert.deepEqual(open, [
    'GET /[lang]/report/[id]/pdf', 'GET /[lang]/report/[id]/xlsx', 'GET /api/transaction-analysis', 'GET /verify-case.html',
    'POST /api/check', 'POST /api/graph/[id]/neighbors', 'POST /api/graph/peer-links',
  ]);
  for (const row of ROUTES.filter(row => row.access === 'cron')) {
    const { text, file } = files.find(entry => entry.path === row.path);
    assert.match(text, /\b(?:rejectUnlessCron|runMonitorSchedule)\(request/, `${file} must check the scheduler secret`);
  }
});

test('every route.ts uses the wrapper with its own path, or is listed as public or cron (test 17)', () => {
  for (const { file, path: route, text, methods } of files) {
    const calls = text.match(/\bowner(?:Action)?Route\(/g)?.length ?? 0;
    const levels = methods.flatMap(method => rowsOf(route, method));
    if (!levels.some(signed)) {
      assert.equal(calls, 0, `${file} is public or cron but calls ownerRoute`);
      continue;
    }
    assert.ok(levels.every(signed), `${file}: a file is either signed-in or not`);
    const literal = JSON.stringify(route).replace(/[[\]]/g, '\\$&');
    // ownerActionRoute reads the action from the body after sign-in (review L-1 of S1).
    const actionGate = `\\bownerActionRoute\\(request, ${literal}, `;
    const named = text.match(new RegExp(`\\bownerRoute\\(request, (?:${literal}|\\{ path: ${literal}, action: )|${actionGate}`, 'g'))?.length ?? 0;
    assert.ok(calls >= 1, `${file} must call ownerRoute`);
    assert.equal(named, calls, `${file}: every ownerRoute call names ${route}`);
    for (const method of methods) {
      const access = new Set(rowsOf(route, method).map(row => row.access));
      if (access.size > 1) assert.match(text, new RegExp(`\\bownerRoute\\(request, \\{ path: ${literal}, action: |${actionGate}`),
        `${file}: ${method} has several levels, so it must pass the action it is about to do`);
    }
  }
});

test('no signed-in handler reads the request body before the sign-in check (review L-1 of S1)', () => {
  // Before the wrapper a handler may read the URL, headers and method, but neither the body nor hand the request on.
  const bodyRead = /\brequest\.(?:json|text|formData|arrayBuffer|blob|body|clone)\b|\b\w+\(request\b(?!\.(?:url|headers|method)\b)/;
  let handlers = 0;
  for (const { file, path: route, text, methods } of files) {
    for (const method of methods.filter(method => rowsOf(route, method).some(signed))) {
      // The handler is `export function GET(` or a function exported under the method's name.
      const name = new RegExp(`\\b(\\w+) as ${method}\\b`).exec(text)?.[1] ?? method;
      const signature = text.search(new RegExp(`(?:export )?(?:async )?function ${name}\\(`));
      // The body of the function starts after its parameter list.
      const start = signature < 0 ? -1 : text.indexOf(') {', signature) + 3;
      const gate = start < 3 ? -1 : text.slice(start).search(/\bowner(?:Action)?Route\(/);
      assert.ok(gate > 0, `${file}: ${method} has no sign-in wrapper`);
      assert.doesNotMatch(text.slice(start, start + gate), bodyRead, `${file}: ${method} reads the body before the sign-in check`);
      handlers++;
    }
  }
  assert.equal(handlers, new Set(ROUTES.filter(signed).map(row => `${row.method} ${row.path}`)).size);
});

test('the actions of each handler are listed: action literals of its schema and the dossier formats', () => {
  const formats = [...fs.readFileSync(path.join(root, 'src/lib/cases/dossier.ts'), 'utf8')
    .match(/DOSSIER_FORMATS = \[([^\]]*)\]/)[1].matchAll(/"([a-z]+)"/g)].map(match => match[1]);
  assert.ok(formats.length >= 5);
  for (const { file, path: route, text } of files) {
    const actions = new Set();
    for (const match of text.matchAll(/\baction: z\.(?:literal\(("[^"]+")\)|enum\(\[([^\]]+)\]\))/g)) {
      for (const name of (match[1] ?? match[2]).matchAll(/"([^"]+)"/g)) actions.add(name[1]);
    }
    if (/z\.enum\(DOSSIER_FORMATS\)/.test(text)) formats.forEach(format => actions.add(format));
    const listed = new Set(rowsOf(route).map(row => row.action).filter(Boolean));
    for (const action of actions) assert.ok(listed.has(action), `${file}: action ${action} is missing from the list`);
    for (const action of listed) assert.ok(actions.has(action) || text.includes(`"${action}"`), `${route}: listed action ${action} is not in the handler`);
  }
});

test('file downloads and imports need a fresh code; the PDF needs the owner level only (test 13)', () => {
  for (const row of ROUTES) {
    if (row.file === 'export' || row.file === 'import') assert.ok(row.access === 'fresh' || row.access === 'public', `${row.method} ${row.path} ${row.action ?? ''}`);
    if (row.file === 'import') assert.equal(row.access, 'fresh');
    if (row.file === 'pdf') assert.ok(row.access === 'owner' || row.access === 'public');
  }
  const level = (route, method, action) => ROUTES.find(row => row.path === route && row.method === method && row.action === action)?.access;
  for (const format of ['csv', 'json', 'xlsx']) assert.equal(level('/api/cases/[id]/dossier', 'GET', format), 'fresh');
  assert.equal(level('/api/cases/[id]/dossier', 'POST', 'zip'), 'fresh');
  assert.equal(level('/api/cases/[id]/dossier', 'GET', 'pdf'), 'owner');
  assert.equal(level('/api/saved-reports/[id]/pdf', 'GET'), 'owner');
  assert.equal(level('/api/batch-checks', 'GET', 'csv'), 'fresh');
  assert.equal(level('/api/batch-checks', 'POST', 'start'), 'fresh');
  assert.equal(level('/api/lists', 'POST', 'import'), 'fresh');
  assert.equal(level('/api/lists/named', 'POST', 'import'), 'fresh');
  assert.equal(level('/api/lists', 'POST', 'preview'), 'owner');
  // Whatever sends a file or reads a CSV is marked, so the rule above sees it.
  for (const { file, path: route, text } of files) {
    if (/Content-Disposition/.test(text)) assert.ok(rowsOf(route).some(row => row.file), `${file} sends a file but no row says so`);
    if (/\bparse\w*Csv\(/.test(text)) assert.ok(rowsOf(route).some(row => row.file === 'import'), `${file} reads a CSV but has no import row`);
  }
});

test('the level of a request: an exact action, otherwise the strictest of its method; nothing for an unlisted one', () => {
  assert.equal(routeAccess('/api/lists', 'POST', 'add'), 'owner');
  assert.equal(routeAccess('/api/lists', 'POST', 'import'), 'fresh');
  assert.equal(routeAccess('/api/lists', 'POST', 'unknown'), 'fresh');
  assert.equal(routeAccess('/api/lists', 'POST', undefined), 'fresh');
  assert.equal(routeAccess('/api/account', 'POST', undefined), 'owner');
  assert.equal(routeAccess('/api/cases/[id]/dossier', 'GET', 'zip'), 'fresh');
  assert.equal(routeAccess('/api/cases', 'GET'), 'owner');
  assert.equal(routeAccess('/api/cases', 'DELETE'), null);
  assert.equal(routeAccess('/api/check', 'POST'), null);
  assert.equal(routeAccess('/api/cron/monitor', 'GET'), null);
});

// Deletions inside SQL functions and migrations (00-security.md, section 9). A new `delete from` must be added here on purpose.
const SQL_DELETIONS = [
  '20261130054738_wallet_address_mentions.sql public.wallet_address_mentions',
  '20261130054738_wallet_address_mentions.sql public.wallet_address_mentions',
  '20261201162000_wallet_transaction_api_checks.sql public.wallet_transaction_api_checks',
  '20261201192000_wallet_case_lifecycle.sql public.wallet_case_stream_leases',
  '20261216130000_named_lists_wallet_only.sql public.wallet_named_entries',
  '20261217010000_core_budget.sql public.core_budget',
];

test('migrations delete only from the listed tables', () => {
  const dir = path.join(root, 'supabase/migrations');
  const found = fs.readdirSync(dir).filter(name => name.endsWith('.sql')).sort().flatMap(name =>
    [...fs.readFileSync(path.join(dir, name), 'utf8').matchAll(/\bdelete\s+from\s+([\w.]+)/gi)].map(match => `${name} ${match[1].toLowerCase()}`));
  assert.deepEqual(found, SQL_DELETIONS);
});

test('the count of signed-in actions', () => {
  const owner = ROUTES.filter(row => row.access === 'owner').length, fresh = ROUTES.filter(row => row.access === 'fresh').length;
  const pairs = new Set(ROUTES.filter(signed).map(row => `${row.method} ${row.path}`)).size;
  console.log(`routes.manifest: ${files.length} route files; ${owner + fresh} signed-in actions (${owner} owner, ${fresh} fresh) in ${pairs} file-method pairs; `
    + `${ROUTES.filter(row => row.access === 'public').length} public, ${ROUTES.filter(row => row.access === 'cron').length} cron`);
  assert.equal(owner + fresh, 79);
  assert.equal(fresh, 8);
});
