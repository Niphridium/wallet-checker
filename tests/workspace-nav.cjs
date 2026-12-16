/* Workspace navigation: one array of programs and items, and the pure map from a page address to its program and item. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function load(file) {
  const { outputText } = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(require, fixture, fixture.exports);
  return fixture.exports;
}
const { WORKSPACE_NAV, WORKSPACE_HOME, workspaceLocation } = load('src/components/workspace-nav.ts');
const where = (pathname, from) => {
  const { program, item } = workspaceLocation(pathname, from);
  return [program?.id, item?.id].filter(Boolean).join('/');
};

test('programs are Graph and Relay; Market waits for its first page', () => {
  assert.deepEqual(WORKSPACE_NAV.map(program => program.id), ['graph', 'relay']);
  assert.deepEqual(WORKSPACE_NAV.map(program => program.label.ru), ['Граф', 'Relay']);
  assert.deepEqual(WORKSPACE_NAV.flatMap(program => program.items.map(item => item.label.ru)),
    ['Проверить', 'Расследования', 'Радар', 'Отчёты', 'Списки и метки', 'Кейсы', 'Помощник']);
  assert.equal(WORKSPACE_HOME.href, '/account');
  assert.equal(WORKSPACE_HOME.label.ru, 'Сегодня');
});

test('every program has at most six items, every item its own id, icon and both languages', () => {
  const items = WORKSPACE_NAV.flatMap(program => program.items);
  for (const program of WORKSPACE_NAV) assert.ok(program.items.length <= 6, program.id);
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
  assert.equal(new Set(items.map(item => item.icon)).size, items.length);
  for (const item of items) {
    assert.ok(item.label.ru && item.label.en, item.id);
    assert.equal(where(item.href), WORKSPACE_NAV.find(program => program.items.includes(item)).id + '/' + item.id, item.href);
  }
});

test('each tab of a page lights its menu item (spec 5.2)', () => {
  const expected = {
    'graph/check': ['/analysis', '/analysis/wallet', '/analysis/transaction', '/analysis/batch', '/analysis/trace', '/analysis/sanctions'],
    'graph/investigations': ['/graphs', '/graphs/new'],
    'graph/radar': ['/radar', '/monitoring', '/monitoring/radar', '/monitoring/alerts'],
    'graph/reports': ['/risk-reports', '/analysis/history', '/address-history', '/analysis/fund-sources', '/analysis/fund-destinations', '/analysis/coinjoin'],
    'graph/lists': ['/lists', '/entities'],
    'relay/cases': ['/cases', '/cases/7d1f8a62-3b7e-4c35-9f61-0a3c8e5b2d41'],
    'relay/assistant': ['/assistant'],
  };
  for (const [location, pages] of Object.entries(expected)) {
    for (const page of pages) {
      assert.equal(where(page), location, page);
      assert.equal(where('/ru' + page), location, '/ru' + page);
      assert.equal(where('/en' + page + '/'), location, '/en' + page + '/');
    }
  }
});

test('Today, search and unknown pages belong to no program', () => {
  for (const page of ['/ru/account', '/en/search', '/ru', '/', '/ru/report/abc', '/ru/analysisx', '/ru/graphsx', '/russia/radar']) assert.equal(where(page), '', page);
});

test('query and hash do not change the location; a graph opened from the list stays in Investigations', () => {
  assert.equal(where('/ru/radar?wallet=1#map'), 'graph/radar');
  assert.equal(where('/ru/cases/7d1f8a62-3b7e-4c35-9f61-0a3c8e5b2d41', 'graphs'), 'graph/investigations');
  assert.equal(where('/ru/cases/7d1f8a62-3b7e-4c35-9f61-0a3c8e5b2d41', null), 'relay/cases');
  assert.equal(where('/ru/cases', 'graphs'), 'relay/cases');
  assert.equal(where('/ru/radar', 'graphs'), 'graph/radar');
});

test('every workspace page except Today, search and the report has a menu item', () => {
  const base = path.join(root, 'src/app/[lang]/(workspace)');
  const pages = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'page.tsx') pages.push('/' + path.relative(base, dir).split(path.sep).join('/'));
    }
  })(base);
  assert.ok(pages.length > 15);
  for (const page of pages) {
    const url = page.replace('[mode]', 'wallet').replace('[id]', '7d1f8a62-3b7e-4c35-9f61-0a3c8e5b2d41');
    if (['/account', '/search'].includes(page) || page.startsWith('/report/')) assert.equal(where(url), '', page);
    else assert.notEqual(where(url), '', page);
  }
});

test('page tabs follow spec 5.2 and each tab lights its own item', () => {
  const { workspaceItem } = load('src/components/workspace-nav.ts');
  const tabs = id => workspaceItem(id).tabs.map(tab => tab.label.ru);
  assert.deepEqual(tabs('check'), ['Кошелёк', 'Транзакция', 'Несколько адресов', 'Связь адресов', 'Санкции и метки']);
  assert.deepEqual(tabs('reports'), ['Сохранённые', 'История', 'Где встречался адрес', 'Источники средств', 'Куда ушли', 'CoinJoin']);
  assert.deepEqual(tabs('radar'), ['Адреса', 'Сигналы']);
  assert.deepEqual(tabs('lists'), ['Мои списки', 'Метки адресов']);
  for (const program of WORKSPACE_NAV) for (const item of program.items) for (const tab of item.tabs ?? []) {
    assert.equal(where(tab.href), program.id + '/' + item.id, tab.href);
    assert.ok(tab.label.en, tab.href);
  }
  assert.throws(() => workspaceItem('market'));
});
