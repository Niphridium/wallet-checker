/* Workspace menus (05-app.md §б, layout of 17.12 «Карта»; CA-1, CA-2): one nav.ts per program in its own folder, the list of programs in the page layer,
   and currentNav, the pure map from a page address to its program and item. The menu is a convenience, not protection: routes are
   closed by ownerRoute and src/app/routes.manifest.ts (tests/routes-manifest.cjs). */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const modules = new Map();
/** Loads a TypeScript module of src with `@/` and relative imports; packages come from node_modules. */
function load(file) {
  const target = [file, file + '.ts', file + '.tsx', file + '/index.ts'].find(candidate => fs.existsSync(path.join(root, candidate)) && fs.statSync(path.join(root, candidate)).isFile());
  if (!target) throw new Error('no module ' + file);
  if (modules.has(target)) return modules.get(target);
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, target), 'utf8'), {
    fileName: target, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const fixture = { exports: {} };
  modules.set(target, fixture.exports);
  new Function('require', 'module', 'exports', outputText)(name => name.startsWith('@/') ? load('src/' + name.slice(2))
    : name.startsWith('.') ? load(path.posix.join(path.posix.dirname(target), name)) : require(name), fixture, fixture.exports);
  modules.set(target, fixture.exports);
  return fixture.exports;
}

const { WORKSPACE_NAV, WORKSPACE_HOME, currentNav } = load('src/app/[lang]/(workspace)/nav.ts');
const { navItem } = load('src/shared/nav.ts');
const { analysisModes } = load('src/lib/analysis/modes.ts');
const caseId = '7d1f8a62-3b7e-4c35-9f61-0a3c8e5b2d41';
/** `program/item` of a page, or '' outside the programs. `query`: the page's query string. */
const where = (pathname, query) => {
  const { program, item } = currentNav(pathname, query === undefined ? undefined : new URLSearchParams(query));
  return [program?.id, item?.id].filter(Boolean).join('/');
};

/** Pages of the workspace (route group dropped): `/analysis/[mode]`, `/cases/[id]`… */
function workspacePages() {
  const base = path.join(root, 'src/app/[lang]/(workspace)');
  const pages = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.name === 'page.tsx') pages.push(('/' + path.relative(base, dir).split(path.sep).filter(part => !/^\(.*\)$/.test(part)).join('/')).replace(/\/$/, '') || '/');
    }
  })(base);
  return pages;
}
/** Values a dynamic segment takes in this test. A page with another dynamic segment must add its values here. */
const SAMPLES = { '[mode]': analysisModes, '[id]': [caseId] };
/** The addresses a page answers: each dynamic segment takes its sample values. */
function addresses(page) {
  return page.split('/').slice(1).reduce((found, part) => {
    const values = /^\[.*\]$/.test(part) ? SAMPLES[part] : [part];
    if (!values) throw new Error(`${page}: add sample values of ${part} to SAMPLES`);
    return found.flatMap(prefix => values.map(value => prefix + '/' + value));
  }, ['']);
}

/** Workspace pages outside every program's menu, each with its reason (05-app.md §б, «Каждый адрес: где он в меню»). */
const OUTSIDE = {
  '/account': '«Сегодня»: the first page after sign-in, the link at the name in the top bar',
  '/search': 'the search of the top bar',
};

/** Problems of a set of program menus against the pages that exist (05-app.md §б, rules of tests/nav.cjs). */
function menuProblems(programs, pages) {
  const problems = [];
  const answered = new Set(pages.flatMap(addresses));
  const owner = new Map();
  const both = (label, what) => { if (!label?.ru || !label?.en) problems.push(`${what} needs a label in both languages`); };
  if (new Set(programs.map(program => program.id)).size !== programs.length) problems.push('two programs share an id');
  const items = programs.flatMap(program => program.items);
  if (new Set(items.map(item => item.id)).size !== items.length) problems.push('two items share an id');
  for (const program of programs) {
    both(program.label, program.id);
    if (program.items.length > 5) problems.push(`${program.id} has ${program.items.length} items; at most 5`);
    for (const item of program.items) {
      both(item.label, item.id);
      if (new Set((item.tabs ?? []).map(tab => tab.id)).size !== (item.tabs ?? []).length) problems.push(`${item.id}: two tabs share an id`);
      for (const link of [item, ...(item.tabs ?? [])]) {
        both(link.label, `${item.id}: ${link.href}`);
        // A tab may be a view of its page by query (the radar's «Сигналы», wave C2): the page is the path before «?».
        if (!answered.has(link.href.split('?')[0])) problems.push(`${item.id}: ${link.href} has no page.tsx in src/app/[lang]/(workspace)`);
      }
      for (const prefix of item.match ?? []) {
        if (![...answered].some(address => address === prefix || address.startsWith(prefix + '/'))) problems.push(`${item.id}: no page at or under ${prefix}`);
      }
      for (const segment of new Set([item.href, ...(item.tabs ?? []).map(tab => tab.href), ...(item.match ?? [])])) {
        if (owner.has(segment)) problems.push(`${segment} belongs to two items: ${owner.get(segment)} and ${item.id}`);
        else owner.set(segment, item.id);
      }
    }
  }
  return problems;
}

/** Every workspace page lights an item or has a row in `outside`; a page there lights nothing; a row names a page. */
function pageProblems(locate, pages, outside) {
  const problems = [];
  for (const page of pages) {
    for (const address of addresses(page)) {
      const location = locate(address);
      if (Object.hasOwn(outside, page)) { if (location) problems.push(`${address} is outside the menu, yet lights ${location}`); }
      else if (!location) problems.push(`${address} lights no menu item: add it to a program's nav.ts or a row to OUTSIDE`);
    }
  }
  for (const page of Object.keys(outside)) if (!pages.includes(page)) problems.push(`OUTSIDE names ${page}, which is no page`);
  return problems;
}

test('programs are Graph, Relay and Market, in this order of the top bar (wave MS1: Market with «Загрузки»)', () => {
  assert.deepEqual(WORKSPACE_NAV.map(program => program.id), ['graph', 'relay', 'market']);
  assert.deepEqual(WORKSPACE_NAV.map(program => program.label.ru), ['Граф', 'Relay', 'Рынок']);
  assert.deepEqual(WORKSPACE_NAV.flatMap(program => program.items.map(item => item.label.ru)),
    ['Проверка', 'Расследования', 'Радар', 'Отчёты', 'Списки', 'Входящие', 'Кейсы', 'Схемы', 'Журнал', 'Загрузки']);
  assert.equal(WORKSPACE_HOME.href, '/account');
  assert.equal(WORKSPACE_HOME.label.ru, 'Сегодня');
});

test('each program keeps its menu in src/programs/<p>/nav.ts, and the switcher lists exactly those menus', () => {
  const folders = fs.readdirSync(path.join(root, 'src/programs'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  const menus = folders.filter(folder => fs.existsSync(path.join(root, 'src/programs', folder, 'nav.ts'))).map(folder => {
    const found = Object.values(load(`src/programs/${folder}/nav.ts`)).filter(value => value && Array.isArray(value.items));
    assert.equal(found.length, 1, `src/programs/${folder}/nav.ts exports one menu`);
    assert.equal(found[0].id, folder, `the menu in src/programs/${folder} is the menu of ${folder}`);
    return found[0];
  });
  // The folders come in the order of their names; the order of the bar is the list's own (the test above).
  const byId = list => [...list].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId(WORKSPACE_NAV), byId(menus));
  for (const program of WORKSPACE_NAV) assert.equal(program, menus.find(menu => menu.id === program.id), program.id);
  const lists = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.tsx?$/.test(entry.name) && /\bWORKSPACE_NAV\s*=/.test(fs.readFileSync(path.join(root, file), 'utf8'))) lists.push(file);
    }
  })('src');
  assert.deepEqual(lists, ['src/app/[lang]/(workspace)/nav.ts']);
});

test('the menus pass every rule: a page for each link, at most five items, no segment in two items, both languages', () => {
  assert.deepEqual(menuProblems(WORKSPACE_NAV, workspacePages()), []);
});

test('every workspace page lights an item, or has a row outside the menu with its reason', () => {
  const pages = workspacePages();
  assert.ok(pages.length > 15, String(pages.length));
  assert.deepEqual(pageProblems(where, pages, OUTSIDE), []);
});

test('probe: a menu item without a page, a sixth item and a shared segment fail', () => {
  const pages = workspacePages();
  const label = { ru: 'Проба', en: 'Probe' };
  const probe = { id: 'probe', label, items: [{ id: 'probe', label, href: '/probe-without-page' }] };
  assert.deepEqual(menuProblems([...WORKSPACE_NAV, probe], pages), ['probe: /probe-without-page has no page.tsx in src/app/[lang]/(workspace)']);
  const tab = { ...WORKSPACE_NAV[0], items: [{ ...WORKSPACE_NAV[0].items[0], tabs: [...(WORKSPACE_NAV[0].items[0].tabs ?? []), { id: 'probe', label, href: '/analysis/probe' }] }, ...WORKSPACE_NAV[0].items.slice(1)] };
  assert.deepEqual(menuProblems([tab, WORKSPACE_NAV[1]], pages), ['check: /analysis/probe has no page.tsx in src/app/[lang]/(workspace)']);
  const extra = ['a', 'b', 'c', 'd', 'e', 'f'].slice(0, 6 - WORKSPACE_NAV[1].items.length);
  assert.ok(extra.length > 0, 'relay already has six items');
  const crowded = { ...WORKSPACE_NAV[1], items: [...WORKSPACE_NAV[1].items, ...extra.map(id => ({ id, label, href: '/assistant' }))] };
  const problems = menuProblems([WORKSPACE_NAV[0], crowded], pages);
  assert.ok(problems.includes('relay has 6 items; at most 5'), problems.join('\n'));
  assert.ok(problems.includes('/assistant belongs to two items: cases and a'), problems.join('\n'));
  const twin = { ...WORKSPACE_NAV[1], items: [...WORKSPACE_NAV[1].items, { id: 'twin', label, href: '/cases', match: ['/radar'] }] };
  assert.deepEqual(menuProblems([WORKSPACE_NAV[0], twin], pages), ['/cases belongs to two items: cases and twin', '/radar belongs to two items: radar and twin']);
  const english = { ...WORKSPACE_NAV[1], items: [{ ...WORKSPACE_NAV[1].items[0], label: { ru: '', en: 'Inbox' } }, ...WORKSPACE_NAV[1].items.slice(1)] };
  assert.deepEqual(menuProblems([WORKSPACE_NAV[0], english], pages), ['inbox needs a label in both languages', 'inbox: /inbox needs a label in both languages']);
  const query = { ...WORKSPACE_NAV[0], items: [{ ...WORKSPACE_NAV[0].items[0], tabs: [{ id: 'probe', label, href: '/probe-view?view=x' }] }] };
  assert.deepEqual(menuProblems([query, WORKSPACE_NAV[1]], pages), ['check: /probe-view?view=x has no page.tsx in src/app/[lang]/(workspace)']);
});

test('probe: a page without an item, an outside page that lights an item and a stale outside row fail', () => {
  const pages = workspacePages();
  assert.deepEqual(pageProblems(where, [...pages, '/probe-page'], OUTSIDE), ['/probe-page lights no menu item: add it to a program\'s nav.ts or a row to OUTSIDE']);
  assert.deepEqual(pageProblems(where, pages, { ...OUTSIDE, '/radar': 'probe' }), ['/radar is outside the menu, yet lights graph/radar']);
  assert.deepEqual(pageProblems(where, pages, { ...OUTSIDE, '/probe-gone': 'probe' }), ['OUTSIDE names /probe-gone, which is no page']);
  assert.throws(() => addresses('/probe/[slug]'), /add sample values of \[slug\]/);
});

test('each tab of a page lights its menu item (spec 5.2)', () => {
  const expected = {
    'graph/check': ['/analysis', '/analysis/wallet', '/analysis/transaction', '/analysis/batch', '/analysis/trace', '/analysis/sanctions'],
    'graph/investigations': ['/graphs', '/graphs/new'],
    'graph/radar': ['/radar'],
    'graph/reports': ['/risk-reports', '/analysis/history', '/address-history', '/analysis/fund-sources', '/analysis/fund-destinations', '/analysis/coinjoin'],
    'graph/lists': ['/lists', '/entities'],
    'relay/inbox': ['/inbox'],
    // «Помощник» left the menu (layout of 17.12): it opens from a case, so its page lights «Кейсы».
    'relay/cases': ['/cases', '/cases/' + caseId, '/assistant'],
    'relay/audit': ['/audit'],
    'market/uploads': ['/market'],
  };
  for (const [location, pages] of Object.entries(expected)) {
    for (const page of pages) {
      assert.equal(where(page), location, page);
      assert.equal(where('/ru' + page), location, '/ru' + page);
      assert.equal(where('/en' + page + '/'), location, '/en' + page + '/');
    }
  }
});

/** Pages titled by their own word, not a menu link's: one object of a menu page (a case, a scheme, a run), a new graph, the assistant
    opened from a case, the pages outside. */
const OWN_TITLE = ['/account', '/search', '/assistant', '/cases/[id]', '/graphs/new', '/flows/[id]', '/runs/[id]'];

const pageSource = page => fs.readFileSync(path.join(root, 'src/app/[lang]/(workspace)', page, 'page.tsx'), 'utf8');

/** A page whose only statement is redirect(…) answers 307 and is never shown, so a title there would be dead code. */
const onlyRedirects = tree => tree.statements.some(node => ts.isFunctionDeclaration(node)
  && node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword) && node.body?.statements.length === 1
  && ts.isExpressionStatement(node.body.statements[0]) && ts.isCallExpression(node.body.statements[0].expression)
  && node.body.statements[0].expression.expression.getText(tree) === 'redirect');

/** Tab-title problems of the workspace pages: every shown page exports generateMetadata; outside OWN_TITLE it names the tab with navTitle. */
function titleProblems(read = pageSource) {
  const problems = OWN_TITLE.filter(page => !workspacePages().includes(page)).map(page => `OWN_TITLE names ${page}, which is no page`);
  for (const page of workspacePages()) {
    const tree = ts.createSourceFile(page, read(page), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const metadata = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'generateMetadata'
      && node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword));
    if (onlyRedirects(tree)) { if (metadata) problems.push(`${page} only redirects; its title is never shown`); }
    else if (!metadata) problems.push(`${page} gives its browser tab no title`);
    else if (!OWN_TITLE.includes(page) && !/\bnavTitle\(navItem\(/.test(metadata.getText(tree))) problems.push(`${page} titles its tab in other words than its menu`);
  }
  return problems;
}

test('every workspace page names its browser tab, a menu page in the words of its menu', () => {
  assert.deepEqual(titleProblems(), []);
});

test('probe: a page without a title, a menu page titled in other words and a titled redirect fail', () => {
  const swap = (target, text) => page => page === target ? text : pageSource(page);
  assert.deepEqual(titleProblems(swap('/radar', 'export default function Radar() { return null; }')), ['/radar gives its browser tab no title']);
  assert.deepEqual(titleProblems(swap('/inbox', 'export async function generateMetadata() { return { title: "Inbox" }; }')),
    ['/inbox titles its tab in other words than its menu']);
  assert.deepEqual(titleProblems(swap('/analysis', 'export async function generateMetadata() { return { title: navTitle(navItem(graphNav, "check"), "ru") }; }\n'
    + 'export default async function AnalysisPage() { redirect("/ru/analysis/wallet"); }')), ['/analysis only redirects; its title is never shown']);
});

test('Today, search and unknown pages belong to no program', () => {
  for (const page of ['/ru/account', '/en/search', '/ru', '/', '/ru/report/abc', '/ru/analysisx', '/ru/graphsx', '/russia/radar']) assert.equal(where(page), '', page);
});

test('query and hash do not change the location; a case opened from Investigations stays in Graph', () => {
  assert.equal(where('/ru/radar?wallet=1#map'), 'graph/radar');
  assert.equal(where('/ru/cases/' + caseId, 'from=graphs'), 'graph/investigations');
  assert.equal(where('/en/cases/' + caseId + '/', '?version=2&from=graphs&q=x'), 'graph/investigations');
  assert.equal(where('/ru/cases/' + caseId), 'relay/cases');
  assert.equal(where('/ru/cases/' + caseId, ''), 'relay/cases');
  assert.equal(where('/ru/cases', 'from=graphs'), 'relay/cases');
  assert.equal(where('/ru/radar', 'from=graphs'), 'graph/radar');
  assert.equal(where('/ru/account', 'from=graphs'), '');
});

test('the links of the investigation list open a case that stays in Graph', () => {
  const { withGraphReturn } = load('src/lib/cases/graph-library.ts');
  const link = new URL(withGraphReturn(`/ru/cases/${caseId}?version=2#case-graph`, { q: 'tron', mode: 'auto', page: 1 }), 'https://nexus.invalid');
  assert.equal(where(link.pathname, link.search), 'graph/investigations');
  assert.equal(withGraphReturn(`/ru/cases/${caseId}`), `/ru/cases/${caseId}`);
});

test('CA-2: from takes one value from a closed list; any other value counts as absent', () => {
  const hostile = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'GRAPHS', 'Graphs', ' graphs', 'graphs ', 'graphs/', '/graphs',
    'graphs/../radar', 'graphs?x=1', 'graphs#x', 'graphs\u0000', 'graphs%00', 'https://evil.example/graphs', '//evil.example', 'javascript:alert(1)',
    'cases', 'radar', 'investigations', 'graph', '', 'graphs,graphs', 'TRxyzFixtureAddress', '0x' + 'a'.repeat(40)];
  for (const value of hostile) {
    assert.equal(where('/ru/cases/' + caseId, new URLSearchParams({ from: value }).toString()), 'relay/cases', JSON.stringify(value));
  }
  assert.equal(where('/ru/cases/' + caseId, 'from=graphs&from=graphs'), 'relay/cases');
  assert.equal(where('/ru/cases/' + caseId, 'from=graphs&from=evil'), 'relay/cases');
  assert.equal(where('/ru/cases/' + caseId, 'from=evil&from=graphs'), 'relay/cases');
  assert.equal(where('/ru/cases/' + caseId, 'From=graphs'), 'relay/cases');
  assert.equal(where('/ru/cases/' + caseId, 'from%00=graphs'), 'relay/cases');
});

test('page tabs follow spec 5.2; each link lights its own item; an unknown item id throws', () => {
  const [graph, relay] = WORKSPACE_NAV;
  // No third layer (layout of 17.12): «Проверка» and «Радар» have no segments; «Разборы» opens the analyses of funds.
  const tabs = id => (navItem(graph, id).tabs ?? []).map(tab => tab.label.ru);
  assert.deepEqual(tabs('check'), []);
  assert.deepEqual(tabs('investigations'), []);
  assert.deepEqual(tabs('radar'), []);
  assert.deepEqual(tabs('reports'), ['Сохранённые', 'История', 'Разборы']);
  assert.deepEqual(tabs('lists'), ['Мои списки', 'Метки адресов']);
  assert.deepEqual((navItem(relay, 'flows').tabs ?? []).map(tab => tab.label.ru), ['Схемы', 'Запуски']);
  for (const program of WORKSPACE_NAV) for (const item of program.items) for (const link of [item, ...(item.tabs ?? [])]) {
    assert.equal(where(link.href), program.id + '/' + item.id, link.href);
  }
  assert.equal(navItem(relay, 'cases').href, '/cases');
  assert.throws(() => navItem(graph, 'market'), /Unknown item market of graph/);
  assert.throws(() => navItem(graph, 'cases'), /Unknown item cases of graph/);
});
