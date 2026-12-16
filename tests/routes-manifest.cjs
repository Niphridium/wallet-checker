/* The one list of route handlers and their access levels: src/app/routes.manifest.ts (00-security.md, C-05 and C-06).
   Security tests 13 and 17 of 01-core-cases.md: every route handler uses the wrapper or is listed as public; file downloads and
   imports need a fresh code, the PDF does not.
   Since review M-1 of S1 the test reads code, not names:
   - the only doors are route.ts files in src/app: a pages folder, a server action ("use server") or a route.tsx/.js fails;
   - exports are read with the TypeScript parser, and an export form the test does not know fails;
   - each signed-in handler ends in its own `return ownerRoute(request, <its path>…)`, and a refusal before it carries literals only;
   - every signed-in and cron handler is loaded and called without credentials: it answers 401 before it touches storage or the network. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const CODE = /\.(?:tsx?|jsx?|[cm][jt]s)$/;
const METHODS = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'];
/** Route segment options Next reads from a route file. The test accepts them with a literal value only. */
const SEGMENT_OPTIONS = ['dynamic', 'dynamicParams', 'revalidate', 'fetchCache', 'runtime', 'preferredRegion', 'maxDuration'];

let disk;
/**
 * Files that decide what Next serves: src, and the root folders Next would read instead of src/app. Path → text (code files only;
 * other files keep their name). `overrides` adds or replaces files (probes).
 */
function tree(overrides = {}) {
  if (!disk) {
    disk = {};
    const walk = dir => {
      for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const file = path.posix.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else disk[file] = CODE.test(entry.name) ? fs.readFileSync(path.join(root, file), 'utf8') : '';
      }
    };
    for (const dir of ['src', 'app', 'pages']) if (fs.existsSync(path.join(root, dir))) walk(dir);
  }
  return { ...disk, ...overrides };
}

const kindOf = file => /\.tsx$/.test(file) ? ts.ScriptKind.TSX : /\.jsx$/.test(file) ? ts.ScriptKind.JSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kindOf(file));
const lineOf = (tree, node) => tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
const isLiteral = node => !!node && (ts.isStringLiteral(node) || ts.isNumericLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
  || [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(node.kind)
  || (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)));
const hasModifier = (node, kind) => !!node.modifiers?.some(modifier => modifier.kind === kind);
const isCallOf = (node, name) => !!node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name;
/** The sign-in wrappers: ownerRoute, and ownerActionRoute, which reads the action from the body after sign-in (review L-1 of S1). */
const isWrapper = node => isCallOf(node, 'ownerRoute') || isCallOf(node, 'ownerActionRoute');

/** The list as data, from the text a probe may replace. It imports nothing. */
function manifest(files) {
  const { outputText } = ts.transpileModule(files['src/app/routes.manifest.ts'], { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => { throw new Error('routes.manifest.ts imports ' + name); }, fixture, fixture.exports);
  return fixture.exports;
}

/** Ways to serve a request besides a route.ts in src/app: a pages folder, a root app folder, other extensions, server actions. */
function doors(files) {
  const problems = [];
  for (const file of Object.keys(files)) {
    if (/^(?:src\/)?pages\//.test(file) || file.startsWith('app/')) problems.push(`${file}: Next serves only src/app here; no pages folder and no root app folder`);
    if (/^src\/app\/(?:.*\/)?route\.[^/]+$/.test(file) && !file.endsWith('/route.ts')) problems.push(`${file}: Next serves it as a route handler; route handlers are route.ts, which this test reads`);
    if (CODE.test(file) && /use server/.test(files[file])) {
      const source = parse(file, files[file]);
      (function visit(node) {
        if (ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) && node.expression.text === 'use server') {
          problems.push(`${file}:${lineOf(source, node)}: "use server" makes a server action, a door past ownerRoute; write a route handler`);
        }
        ts.forEachChild(node, visit);
      })(source);
    }
  }
  const config = fs.readFileSync(path.join(root, 'next.config.ts'), 'utf8');
  if (/\bpageExtensions\b/.test(config)) problems.push('next.config.ts: pageExtensions lets Next serve files this test does not read');
  return problems;
}

/**
 * Route handler files: URL path (route groups dropped), the handlers by method, the segment options, and export forms the test
 * does not know. A handler is `export (async) function METHOD`, or a top-level function exported as `export { fn as METHOD }`.
 */
function routeFiles(files) {
  const routes = [], problems = [];
  for (const file of Object.keys(files).filter(name => /^src\/app\/(?:.*\/)?route\.[^/]+$/.test(name) && CODE.test(name)).sort()) {
    const source = parse(file, files[file]);
    const route = { file, path: '/' + file.slice('src/app/'.length).split('/').slice(0, -1).filter(part => !/^\(.*\)$/.test(part)).join('/'),
      text: files[file], source, handlers: [], options: [] };
    const unknown = (node, what) => problems.push(`${file}:${lineOf(source, node)}: the test does not know ${what}; a route file exports `
      + '`export async function METHOD`, literal segment options and `export { fn as METHOD }` of a function declared in it');
    const functions = new Map(source.statements.filter(node => ts.isFunctionDeclaration(node) && node.name && node.body).map(node => [node.name.text, node]));
    for (const node of source.statements) {
      const exported = hasModifier(node, ts.SyntaxKind.ExportKeyword);
      if (ts.isFunctionDeclaration(node) && exported) {
        if (hasModifier(node, ts.SyntaxKind.DefaultKeyword)) unknown(node, 'export default');
        else if (!node.body || !METHODS.includes(node.name?.text)) unknown(node, `the export of ${node.name?.text}`);
        else route.handlers.push({ method: node.name.text, fn: node });
      } else if (ts.isVariableStatement(node) && exported) {
        const [declaration, ...more] = node.declarationList.declarations;
        const name = ts.isIdentifier(declaration.name) ? declaration.name.text : declaration.name.getText(source);
        if (!(node.declarationList.flags & ts.NodeFlags.Const) || more.length || !SEGMENT_OPTIONS.includes(name) || !isLiteral(declaration.initializer)) unknown(node, `the export of ${name}`);
        else route.options.push(name);
      } else if (ts.isExportDeclaration(node)) {
        if (node.isTypeOnly) continue;
        if (node.moduleSpecifier || !node.exportClause || !ts.isNamedExports(node.exportClause)) { unknown(node, 'a re-export'); continue; }
        for (const element of node.exportClause.elements) {
          if (element.isTypeOnly) continue;
          const fn = functions.get((element.propertyName ?? element.name).text);
          if (!METHODS.includes(element.name.text) || !fn || hasModifier(fn, ts.SyntaxKind.ExportKeyword)) unknown(element, `export { ${element.getText(source)} }`);
          else route.handlers.push({ method: element.name.text, fn });
        }
      } else if (ts.isExportAssignment(node)) unknown(node, 'export default or export =');
      else if (exported && !ts.isTypeAliasDeclaration(node) && !ts.isInterfaceDeclaration(node)) unknown(node, `the export of a ${ts.SyntaxKind[node.kind]}`);
    }
    (function visit(node) {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)
        && ((node.expression.text === 'module' && node.name.text === 'exports') || node.expression.text === 'exports')) unknown(node, 'CommonJS exports');
      ts.forEachChild(node, visit);
    })(source);
    const methods = route.handlers.map(handler => handler.method);
    if (new Set(methods).size !== methods.length) problems.push(`${file} exports a method twice`);
    route.methods = [...new Set(methods)].sort();
    routes.push(route);
  }
  return { routes, problems };
}

const signed = row => row.access === 'owner' || row.access === 'fresh';

/** Every handler has rows in the list and every row a handler; levels are known; several rows of one method need actions. */
function coverage(routes, ROUTES) {
  const problems = [];
  const rowsOf = (route, method) => ROUTES.filter(row => row.path === route && (!method || row.method === method));
  for (const { file, path: route, methods } of routes) {
    if (!methods.length) problems.push(`${file} exports no handler`);
    for (const method of methods) if (!rowsOf(route, method).length) problems.push(`${file}: ${method} ${route} is missing from src/app/routes.manifest.ts`);
  }
  for (const row of ROUTES) {
    if (!routes.some(entry => entry.path === row.path && entry.methods.includes(row.method))) problems.push(`${row.method} ${row.path} is listed but no route.ts exports it`);
    if (!['public', 'cron', 'owner', 'fresh'].includes(row.access)) problems.push(`${row.method} ${row.path}: unknown level ${row.access}`);
  }
  const keys = ROUTES.map(row => `${row.method} ${row.path} ${row.action ?? ''}`);
  for (const key of keys.filter((key, i) => keys.indexOf(key) !== i)) problems.push(`the row ${key} repeats`);
  for (const route of new Set(ROUTES.map(row => row.path))) {
    for (const method of new Set(rowsOf(route).map(row => row.method))) {
      const rows = rowsOf(route, method);
      if (rows.length > 1 && !rows.every(row => row.action)) problems.push(`${method} ${route}: several rows need an action each`);
      if (rows.length > 1 && !rows.every(signed)) problems.push(`${method} ${route}: public and cron rows have no actions`);
    }
  }
  return problems;
}

/** The path an ownerRoute call names: `"/api/x"` or `{ path: "/api/x", action }`. */
function wrapperPath(argument) {
  if (argument && ts.isStringLiteral(argument)) return argument.text;
  const property = argument && ts.isObjectLiteralExpression(argument)
    && argument.properties.find(entry => ts.isPropertyAssignment(entry) && entry.name.getText() === 'path');
  return property && ts.isStringLiteral(property.initializer) ? property.initializer.text : undefined;
}

/**
 * Signed-in handlers end in their own `return ownerRoute(request, <their path>…)`: one call per handler and no other call in the
 * file. A return before it is a refusal whose first argument carries literals only, so nothing is read before the session.
 * Public and cron files never call ownerRoute; a cron handler starts with the scheduler's secret.
 */
function wrappers(routes, ROUTES) {
  const problems = [];
  for (const { file, path: route, source, handlers } of routes) {
    const levels = handlers.map(({ method }) => ROUTES.filter(row => row.path === route && row.method === method));
    const all = ownerRouteCalls(source);
    if (!levels.flat().some(signed)) {
      if (all.length) problems.push(`${file} is public or cron but calls ownerRoute`);
    } else if (!levels.flat().every(signed)) problems.push(`${file}: a file is either signed-in or not`);
    const functions = new Set();
    let inside = 0;
    for (const [index, { method, fn }] of handlers.entries()) {
      const rows = levels[index];
      const where = `${file}: ${method}`;
      if (rows.some(row => row.access === 'cron')) {
        if (!cronGuarded(fn)) problems.push(`${where} must start with \`const rejected = rejectUnlessCron(request); if (rejected) return rejected;\` or be \`return runMonitorSchedule(request…)\``);
        continue;
      }
      if (!rows.length || !rows.every(signed)) continue;
      if (functions.has(fn)) continue;
      functions.add(fn);
      const request = fn.parameters[0]?.name;
      const last = fn.body.statements.at(-1);
      const call = last && ts.isReturnStatement(last) && isWrapper(last.expression) ? last.expression : undefined;
      if (!call) {
        problems.push(`${where} must end in \`return ownerRoute(request, "${route}", …)\``);
        continue;
      }
      const [first, target] = call.arguments;
      if (!request || !ts.isIdentifier(request) || !first || !ts.isIdentifier(first) || first.text !== request.text) problems.push(`${where}: ownerRoute must get the request the handler got`);
      if (wrapperPath(target) !== route) problems.push(`${where}: ownerRoute must name ${route}, not ${wrapperPath(target) ?? 'a computed path'}`);
      if (new Set(rows.map(row => row.access)).size > 1 && !isCallOf(call, 'ownerActionRoute')
        && !(ts.isObjectLiteralExpression(target) && target.properties.some(entry => entry.name?.getText() === 'action'))) {
        problems.push(`${where} has several levels, so it must pass the action it is about to do`);
      }
      const calls = ownerRouteCalls(fn.body).length;
      inside += calls;
      if (calls !== 1) problems.push(`${where} calls ownerRoute ${calls} times; once`);
      (function visit(node, nested) {
        if (!nested && ts.isReturnStatement(node) && node !== last) {
          const reply = node.expression;
          const literal = reply && ts.isCallExpression(reply) && reply.arguments[0] && ts.isObjectLiteralExpression(reply.arguments[0])
            && reply.arguments[0].properties.every(entry => ts.isPropertyAssignment(entry) && isLiteral(entry.initializer));
          if (!literal) problems.push(`${file}:${lineOf(source, node)}: ${method} returns before ownerRoute; that refusal may carry literals only`);
        }
        ts.forEachChild(node, child => visit(child, nested || ts.isFunctionLike(child)));
      })(fn.body, false);
    }
    if (functions.size && all.length > inside) problems.push(`${file} calls ownerRoute outside its signed-in handlers`);
  }
  return problems;
}

function ownerRouteCalls(node) {
  const calls = [];
  (function visit(child) {
    if (isWrapper(child)) calls.push(child);
    ts.forEachChild(child, visit);
  })(node);
  return calls;
}

/** `const rejected = rejectUnlessCron(request); if (rejected) return rejected;` first, or only `return runMonitorSchedule(request…)`. */
function cronGuarded(fn) {
  const request = fn.parameters[0]?.name;
  if (!request || !ts.isIdentifier(request)) return false;
  const [first, second] = fn.body.statements;
  const byRequest = call => call.arguments[0] && ts.isIdentifier(call.arguments[0]) && call.arguments[0].text === request.text;
  if (fn.body.statements.length === 1 && ts.isReturnStatement(first) && isCallOf(first.expression, 'runMonitorSchedule')) return byRequest(first.expression);
  if (!first || !ts.isVariableStatement(first) || !second || !ts.isIfStatement(second)) return false;
  const [declaration] = first.declarationList.declarations;
  if (!declaration || !ts.isIdentifier(declaration.name) || !isCallOf(declaration.initializer, 'rejectUnlessCron') || !byRequest(declaration.initializer)) return false;
  const name = declaration.name.text;
  const returned = ts.isReturnStatement(second.thenStatement) ? second.thenStatement
    : ts.isBlock(second.thenStatement) && second.thenStatement.statements.length === 1 && ts.isReturnStatement(second.thenStatement.statements[0]) ? second.thenStatement.statements[0] : undefined;
  return ts.isIdentifier(second.expression) && second.expression.text === name && !second.elseStatement
    && !!returned?.expression && ts.isIdentifier(returned.expression) && returned.expression.text === name;
}

/**
 * A file goes out with a Content-Disposition header, set in a route file whose rows mark the file (`file`); a CSV import has an
 * import row. Read from string literals and template texts of all of src, so a helper outside the route files cannot hide one.
 */
function downloads(files, routes, ROUTES) {
  const problems = [];
  for (const [file, text] of Object.entries(files)) {
    if (!CODE.test(file) || !/content-disposition/i.test(text)) continue;
    const source = parse(file, text);
    let found = false;
    (function visit(node) {
      if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && /content-disposition/i.test(node.text)) found = true;
      ts.forEachChild(node, visit);
    })(source);
    if (!found) continue;
    const route = routes.find(entry => entry.file === file);
    if (!route) problems.push(`${file} sets Content-Disposition outside a route file; set it in the route file, where this test sees it`);
    else if (!ROUTES.some(row => row.path === route.path && row.file)) problems.push(`${file} sends a file but no row says so`);
  }
  for (const { file, path: route, text } of routes) {
    if (/\bparse\w*Csv\(/.test(text) && !ROUTES.some(row => row.path === route && row.file === 'import')) problems.push(`${file} reads a CSV but has no import row`);
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------------------------------
// Calls without credentials. Storage and the network are fakes that record every use; the session check must come first.

const caseId = '7d1f8a62-3b7e-4c35-9f61-0a3c8e5b2d41';
const runId = '9b2e4c71-5a3d-4e86-8f10-2c7d9e3b4a52';
const used = [];
const calls = { count: 0 };
Object.assign(process.env, {
  SUPABASE_URL: 'https://storage.fixture.invalid', SUPABASE_SECRET_KEY: 'fixture-secret-key', SUPABASE_PUBLISHABLE_KEY: 'fixture-publishable-key',
  CRON_SECRET: 'fixture-cron-secret-'.padEnd(48, 'x'),
});
globalThis.fetch = async input => {
  used.push('fetch ' + String(input?.url ?? input));
  throw new TypeError('the network is closed in this test');
};
const STUBS = {
  'server-only': {},
  '@supabase/supabase-js': { createClient: () => { used.push('storage client'); throw new Error('storage was opened before the session check'); } },
};

/**
 * Loads src modules from `files` (probes replace some), with `@/` and relative imports; packages from node_modules. The PDF
 * renderer is ESM only, so the caller imports it (`packages`), as tests/cases.cjs does.
 */
function loader(files, packages) {
  const modules = new Map();
  const load = (file, from) => {
    const target = [file, ...['.ts', '.tsx', '.js', '.cjs', '.json', '/index.ts'].map(ext => file + ext)].find(candidate => Object.hasOwn(files, candidate) && (CODE.test(candidate) || candidate.endsWith('.json')))
      ?? [file, file + '.json'].find(candidate => fs.existsSync(path.join(root, candidate)) && fs.statSync(path.join(root, candidate)).isFile());
    if (!target) throw new Error(`${from} imports ${file}, which does not exist`);
    if (modules.has(target)) return modules.get(target).exports;
    const fixture = { exports: {} };
    modules.set(target, fixture);
    const text = files[target] || fs.readFileSync(path.join(root, target), 'utf8');
    if (target.endsWith('.json')) return (fixture.exports = JSON.parse(text));
    const output = /\.[cm]?js$/.test(target) ? text : ts.transpileModule(text, {
      fileName: target, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    new Function('require', 'module', 'exports', '__dirname', '__filename', output)(name => {
      if (Object.hasOwn(STUBS, name)) return STUBS[name];
      if (Object.hasOwn(packages, name)) return packages[name];
      if (name.startsWith('@/')) return load('src/' + name.slice(2), target);
      if (name.startsWith('.')) return load(path.posix.normalize(path.posix.join(path.posix.dirname(target), name)), target);
      return require(require.resolve(name, { paths: [root] }));
    }, fixture, fixture.exports, path.join(root, path.posix.dirname(target)), path.join(root, target));
    return fixture.exports;
  };
  return file => load(file, 'the test');
}

let ip = 0;
async function call(handler, method, url, headers = {}) {
  ip += 1;
  calls.count += 1;
  const request = new Request('https://nexus.invalid' + url, { method, headers: { 'x-real-ip': `192.0.2.${ip % 250}`, 'x-forwarded-for': `198.51.100.${ip % 250}`, ...headers } });
  const response = await handler(request, { params: Promise.resolve({ id: caseId, runId, lang: 'en' }) });
  return { status: response.status, body: await response.text() };
}

/**
 * Loads every route module and calls each signed-in and cron handler without credentials. A signed-in one answers 401
 * {"error":"sign_in"}; a cron one 401 with and without a wrong secret. Nothing may open storage or the network on the way.
 * The methods a module exports at run time must be the ones the parser found.
 */
async function behaviour(files, routes, ROUTES) {
  const problems = [];
  const load = loader(files, { '@react-pdf/renderer': await import('@react-pdf/renderer') });
  for (const { file, path: route, methods, options } of routes) {
    let handlers;
    try {
      handlers = load(file.replace(/\.[^.]+$/, ''));
    } catch (error) {
      problems.push(`${file} does not load: ${error.message}`);
      continue;
    }
    const keys = Object.keys(handlers).sort();
    if (keys.join() !== [...methods, ...options].sort().join()) problems.push(`${file} exports ${keys.join(', ')} at run time; the parser found ${[...methods, ...options].sort().join(', ')}`);
    const url = route.replace('[lang]', 'en').replace('[runId]', runId).replace('[id]', caseId);
    for (const method of keys.filter(key => METHODS.includes(key))) {
      const rows = ROUTES.filter(row => row.path === route && row.method === method);
      const expected = rows.length && rows.every(signed) ? [[{}, 'sign_in']]
        : rows.some(row => row.access === 'cron') ? [[{}, 'Unauthorized'], [{ authorization: 'Bearer wrong-' + 'x'.repeat(40) }, 'Unauthorized']]
          : rows.some(row => row.access === 'public') ? [] : [[{}, 'sign_in']];
      for (const [headers, error] of expected) {
        const before = used.length;
        try {
          const { status, body } = await call(handlers[method], method, url, headers);
          if (status !== 401 || body !== JSON.stringify({ error })) problems.push(`${method} ${route} without credentials answered ${status} ${body.slice(0, 80)}; expected 401 {"error":"${error}"}`);
        } catch (error) {
          problems.push(`${method} ${route} without credentials threw: ${error.message}`);
        }
        if (used.length > before) problems.push(`${method} ${route} without credentials used ${used.slice(before).join(', ')}`);
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------------------------------

const files = tree();
const { ROUTES, routeAccess } = manifest(files);
const { routes, problems: exportProblems } = routeFiles(files);
const rowsOf = (route, method) => ROUTES.filter(row => row.path === route && (!method || row.method === method));
/** All structural problems of a tree; probes pass a changed tree. */
function structure(files) {
  const list = manifest(files).ROUTES;
  const read = routeFiles(files);
  return [...doors(files), ...read.problems, ...coverage(read.routes, list), ...wrappers(read.routes, list), ...downloads(files, read.routes, list)];
}

test('the only doors are route.ts files in src/app: no pages folder, no server action, no route.tsx or .js', () => {
  assert.deepEqual(doors(files), []);
});

test('every export of a route file is a form the test knows', () => {
  assert.ok(routes.length >= 40, String(routes.length));
  assert.deepEqual(exportProblems, []);
  assert.deepEqual(routes.find(route => route.path === '/api/cases/[id]/dossier').methods, ['GET', 'POST']);
});

test('every exported handler has rows in the list, and every row has its handler', () => {
  assert.deepEqual(coverage(routes, ROUTES), []);
});

test('handlers without sign-in are exactly the seven public ones; the scheduler routes check its secret first', () => {
  const open = ROUTES.filter(row => row.access === 'public').map(row => `${row.method} ${row.path}`).sort();
  assert.deepEqual(open, [
    'GET /[lang]/report/[id]/pdf', 'GET /[lang]/report/[id]/xlsx', 'GET /api/transaction-analysis', 'GET /verify-case.html',
    'POST /api/check', 'POST /api/graph/[id]/neighbors', 'POST /api/graph/peer-links',
  ]);
  const cron = ROUTES.filter(row => row.access === 'cron').map(row => routes.find(route => route.path === row.path));
  assert.equal(cron.length, 4);
  for (const route of cron) assert.ok(cronGuarded(route.handlers.find(handler => handler.method === 'GET').fn), route.file);
});

test('every signed-in handler ends in its own ownerRoute call with its path; public and cron files never call it (test 17)', () => {
  assert.deepEqual(wrappers(routes, ROUTES), []);
  const handlers = routes.flatMap(route => route.handlers.filter(({ method }) => rowsOf(route.path, method).every(signed) && rowsOf(route.path, method).length));
  assert.equal(handlers.length, 55); // file and method pairs: R2 removed GET /api/monitoring/radar, wave MS1 adds GET and POST of /api/market
  assert.equal(new Set(handlers.map(handler => handler.fn)).size, 54); // the dossier's one function serves GET and POST
});

test('every signed-in handler answers 401 without a session, and every cron handler without the secret, before storage or network', async () => {
  const before = calls.count;
  assert.deepEqual(await behaviour(files, routes, ROUTES), []);
  assert.equal(calls.count - before, 55 + 4 * 2); // each signed-in file and method once; each cron handler without and with a wrong secret
});

test('no signed-in handler reads the request body before the sign-in check (review L-1 of S1)', () => {
  // Before the wrapper a handler may read the URL, headers and method, but neither the body nor hand the request on.
  const bodyRead = /\brequest\.(?:json|text|formData|arrayBuffer|blob|body|clone)\b|\b\w+\(request\b(?!\.(?:url|headers|method)\b)/;
  let handlers = 0;
  for (const { file, path: route, methods } of routes) {
    const text = files[file];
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
  // The report inside the graph (wave G2): one more format of the dossier route, named in core/cases/graph-report.ts.
  const graphFormat = fs.readFileSync(path.join(root, 'src/core/cases/graph-report.ts'), 'utf8').match(/GRAPH_REPORT_FORMAT = "([a-z-]+)"/)[1];
  assert.equal(graphFormat, 'graph-pdf');
  for (const { file, path: route, text } of routes) {
    const actions = new Set();
    for (const match of text.matchAll(/\baction: z\.(?:literal\(("[^"]+")\)|enum\(\[([^\]]+)\]\))/g)) {
      for (const name of (match[1] ?? match[2]).matchAll(/"([^"]+)"/g)) actions.add(name[1]);
    }
    if (/z\.enum\(DOSSIER_FORMATS\)/.test(text)) formats.forEach(format => actions.add(format));
    if (/z\.literal\(GRAPH_REPORT_FORMAT\)/.test(text)) actions.add(graphFormat);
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
  // TA-5 of 05-app.md: the graph report is a PDF at the owner level, on GET only, like the dossier PDF.
  assert.deepEqual(ROUTES.filter(row => row.action === 'graph-pdf').map(row => `${row.method} ${row.path} ${row.access} ${row.file}`),
    ['GET /api/cases/[id]/dossier owner pdf']);
  assert.equal(level('/api/saved-reports/[id]/pdf', 'GET'), 'owner');
  assert.equal(level('/api/batch-checks', 'GET', 'csv'), 'fresh');
  assert.equal(level('/api/batch-checks', 'POST', 'start'), 'fresh');
  assert.equal(level('/api/lists', 'POST', 'import'), 'fresh');
  assert.equal(level('/api/lists/named', 'POST', 'import'), 'fresh');
  assert.equal(level('/api/lists', 'POST', 'preview'), 'owner');
  // Engine test 18: the release and the export of a scheme need the fresh code; a stop and a run do not (02-decisions.md).
  for (const action of ['request', 'approve', 'reject']) assert.equal(level('/api/flows', 'POST', action), 'fresh');
  assert.equal(level('/api/flows', 'GET', 'export'), 'fresh');
  for (const action of ['create', 'save', 'test', 'archive', 'take_offline']) assert.equal(level('/api/flows', 'POST', action), 'owner');
  assert.equal(level('/api/runs', 'POST', 'start'), 'owner');
  // Whatever sends a file or reads a CSV is marked, so the rule above sees it.
  assert.deepEqual(downloads(files, routes, ROUTES), []);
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

// Probes: each change below opens a door, and the test must fail on it (review M-1 of S1).

const LEAK = `import { storageClient } from "@/lib/storage/server";
export async function GET() {
  const { data } = await storageClient().from("wallet_cases").select("*");
  return Response.json(data);
}
`;
const withRow = row => ({ 'src/app/routes.manifest.ts': files['src/app/routes.manifest.ts'].replace('] as const satisfies readonly Row[];', `  ${row}\n] as const satisfies readonly Row[];`) });

test('probe (review M-1, bypass 1): a route.tsx that reads wallet_cases without a session fails', async () => {
  const probe = tree({ 'src/app/api/leak-tsx/route.tsx': LEAK });
  assert.deepEqual(structure(probe), [
    'src/app/api/leak-tsx/route.tsx: Next serves it as a route handler; route handlers are route.ts, which this test reads',
    'src/app/api/leak-tsx/route.tsx: GET /api/leak-tsx is missing from src/app/routes.manifest.ts',
  ]);
  // Listed as signed-in, under the name the test reads: no ownerRoute, and called without a session it opens storage.
  const listed = tree({ 'src/app/api/leak-tsx/route.ts': LEAK, ...withRow('{ path: "/api/leak-tsx", layer: "graph", method: "GET", access: "owner" },') });
  assert.deepEqual(structure(listed), ['src/app/api/leak-tsx/route.ts: GET must end in `return ownerRoute(request, "/api/leak-tsx", …)`']);
  const read = routeFiles(listed);
  assert.deepEqual(await behaviour(listed, read.routes.filter(route => route.path === '/api/leak-tsx'), manifest(listed).ROUTES), [
    'GET /api/leak-tsx without credentials threw: storage was opened before the session check',
    'GET /api/leak-tsx without credentials used storage client',
  ]);
});

test('probe (review M-1, bypass 2): `const POST = …; export { POST }` without ownerRoute fails, listed or not', async () => {
  const file = 'src/app/api/graphs/route.ts';
  const text = files[file] + '\nconst POST = async () => Response.json(await storageClient().from("wallet_cases").select("*"));\nexport { POST };\n';
  const probe = tree({ [file]: text });
  const problems = structure(probe);
  assert.ok(problems.some(problem => problem.startsWith(`${file}:`) && problem.includes('the test does not know export { POST }')), problems.join('\n'));
  const listed = tree({ [file]: text, ...withRow('{ path: "/api/graphs", layer: "graph", method: "POST", access: "owner" },') });
  const listedProblems = structure(listed);
  assert.ok(listedProblems.some(problem => problem.includes('the test does not know export { POST }')), listedProblems.join('\n'));
  assert.ok(listedProblems.includes('POST /api/graphs is listed but no route.ts exports it'), listedProblems.join('\n'));
  const read = routeFiles(listed);
  const found = await behaviour(listed, read.routes.filter(route => route.file === file), manifest(listed).ROUTES);
  assert.deepEqual(found, [
    `${file} exports GET, POST at run time; the parser found GET`,
    'POST /api/graphs without credentials threw: storage was opened before the session check',
    'POST /api/graphs without credentials used storage client',
  ]);
});

test('probe: the other ways around ownerRoute fail too', () => {
  const graphs = 'src/app/api/graphs/route.ts';
  const cases = 'src/app/api/cases/route.ts';
  const add = (file, text) => tree({ [file]: files[file] + text });
  const expect = (probe, part) => {
    const problems = structure(probe);
    assert.ok(problems.some(problem => problem.includes(part)), `expected «${part}» in:\n${problems.join('\n')}`);
  };
  expect(tree({ 'src/pages/api/leak.ts': LEAK }), 'src/pages/api/leak.ts: Next serves only src/app here');
  expect(tree({ 'pages/leak.tsx': 'export default function Leak() { return null; }\n' }), 'pages/leak.tsx: Next serves only src/app here');
  expect(tree({ 'app/api/leak/route.ts': LEAK }), 'app/api/leak/route.ts: Next serves only src/app here');
  expect(tree({ 'src/app/api/leak/route.js': 'export async function GET() { return Response.json({}); }\n' }), 'src/app/api/leak/route.js: Next serves it as a route handler');
  expect(tree({ 'src/lib/leak-action.ts': '"use server";\nexport async function leak() { return 1; }\n' }), 'src/lib/leak-action.ts:1: "use server"');
  expect(tree({ 'src/components/LeakForm.tsx': 'export function LeakForm() {\n  async function save() {\n    "use server";\n  }\n  return <form action={save} />;\n}\n' }), 'src/components/LeakForm.tsx:3: "use server"');
  expect(add(graphs, '\nexport * from "@/app/api/cases/route";\n'), 'the test does not know a re-export');
  expect(add(graphs, '\nexport { POST } from "@/app/api/cases/route";\n'), 'the test does not know a re-export');
  expect(add(graphs, '\nexport default async function handler() { return Response.json({}); }\n'), 'the test does not know export default');
  expect(add(graphs, '\nasync function helper(request: Request) { return ownerRoute(request, "/api/graphs", async () => Response.json({})); }\nvoid helper;\n'),
    'src/app/api/graphs/route.ts calls ownerRoute outside its signed-in handlers');
  expect(add(graphs, '\nexport const POST = async () => Response.json({});\n'), 'the test does not know the export of POST');
  expect(add(graphs, '\nexport const maxDuration = Number("60");\n'), 'the test does not know the export of maxDuration');
  expect(add(graphs, '\nexport async function helper() { return 1; }\n'), 'the test does not know the export of helper');
  expect(add(graphs, '\nexports.POST = async () => Response.json({});\n'), 'the test does not know CommonJS exports');
  // One call for the whole file is not enough: each signed-in handler has its own, last, with the request and its path.
  expect(tree({ [cases]: files[cases].replace(/export async function POST\(request: Request\) \{/, 'export async function POST(request: Request) {\n  if (request.headers.has("x-probe")) return Response.json(await (await import("@/lib/storage/server")).storageClient().from("wallet_cases").select("*"));') }),
    'POST returns before ownerRoute; that refusal may carry literals only');
  expect(tree({ [graphs]: files[graphs].replace('return ownerRoute(request, "/api/graphs"', 'return ownerRoute(request, "/api/cases"') }), 'GET: ownerRoute must name /api/graphs, not /api/cases');
  expect(tree({ [graphs]: files[graphs].replace('return ownerRoute(request, "/api/graphs"', 'return ownerRoute(new Request("https://nexus.invalid"), "/api/graphs"') }), 'GET: ownerRoute must get the request the handler got');
  expect(tree({ [graphs]: files[graphs].replace('return ownerRoute(request, "/api/graphs"', 'const reply = ownerRoute(request, "/api/graphs"').replace(/\n}\s*$/, '\n  return reply;\n}\n') }),
    'GET must end in `return ownerRoute(request, "/api/graphs", …)`');
  const cron = 'src/app/api/cron/tron-index/route.ts';
  expect(tree({ [cron]: files[cron].replace('const rejected = rejectUnlessCron(request);', 'const rejected = request.headers.has("x-cron") ? null : rejectUnlessCron(request);') }),
    'src/app/api/cron/tron-index/route.ts: GET must start with');
  expect(tree({ 'src/lib/probe-download.ts': 'export const DOWNLOAD = { "Content-Disposition": "attachment" };\n' }), 'src/lib/probe-download.ts sets Content-Disposition outside a route file');
  expect(add(graphs, '\nconst header = `Content-Disposition: ${"attachment"}`;\nvoid header;\n'), 'src/app/api/graphs/route.ts sends a file but no row says so');
  expect(tree({ [graphs]: files[graphs].replace('import { z } from "zod";', 'import { z } from "zod";\nconst DISPOSITION = { "Content-Disposition": "attachment" };\nvoid DISPOSITION;') }),
    'src/app/api/graphs/route.ts sends a file but no row says so');
});

// Deletions inside SQL functions and migrations (00-security.md, section 9). A new `delete from` must be added here on purpose.
const SQL_DELETIONS = [
  '20261130054738_wallet_address_mentions.sql public.wallet_address_mentions',
  '20261130054738_wallet_address_mentions.sql public.wallet_address_mentions',
  '20261201162000_wallet_transaction_api_checks.sql public.wallet_transaction_api_checks',
  '20261201192000_wallet_case_lifecycle.sql public.wallet_case_stream_leases',
  '20261216130000_named_lists_wallet_only.sql public.wallet_named_entries',
  '20261217010000_core_budget.sql public.core_budget',
  '20261217030200_drop_alerts.sql public.wallet_address_mentions',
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
  console.log(`routes.manifest: ${routes.length} route files; ${owner + fresh} signed-in actions (${owner} owner, ${fresh} fresh) in ${pairs} file-method pairs; `
    + `${ROUTES.filter(row => row.access === 'public').length} public, ${ROUTES.filter(row => row.access === 'cron').length} cron`);
  // 81 before C2 and G2; G2 adds the graph-pdf format (+1), C2 the task actions (+13) and removes the alert ones (−3);
  // D1a the actions of schemes, runs and personal lists (+14, four of them fresh).
  // R2 removes /api/monitoring/radar (−1): the address card is GET /api/monitoring?wallet=.
  // MS1 the market's two (+2): reading the uploads at the owner level and the import of a file with a fresh code.
  assert.equal(owner + fresh, 107);
  assert.equal(fresh, 13);
});

test('the route files of the core: the case routes from before, /api/audit (wave C1), /api/tasks and /api/tasks/[id] (wave C2) (test 13)', () => {
  // 01-core-cases.md allows the core four new route files in all: audit (C1), tasks and tasks/[id] (C2), core/status (C3).
  const core = [...new Set(ROUTES.filter(row => row.layer === 'core').map(row => row.path))].sort();
  assert.deepEqual(core, ['/api/audit', '/api/cases', '/api/cases/[id]', '/api/cases/[id]/conclusion', '/api/cases/[id]/deep-check/jobs',
    '/api/cases/[id]/deep-check/jobs/[runId]', '/api/cases/[id]/deep-check/jobs/[runId]/resume', '/api/cases/[id]/dossier',
    '/api/cases/[id]/lifecycle', '/api/cases/[id]/receipts', '/api/cases/[id]/report', '/api/cases/[id]/transfer-review', '/api/cases/report',
    '/api/cron/deep-checks', '/api/tasks', '/api/tasks/[id]']);
  // The journal is read and checked; nothing on the site writes it except the SQL functions of a change.
  assert.deepEqual(ROUTES.filter(row => row.path === '/api/audit').map(row => `${row.method} ${row.action} ${row.access}`), ['GET read owner', 'GET verify owner']);
});
