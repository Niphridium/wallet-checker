/* The market program and the open repository (wave MS1; 03-market.md «Тесты первыми», 16 and 22).
   16 (C-25, C-29): the market folder makes no network call of its own, and nothing the site serves without sign-in reaches it
      through imports, at any depth and through any layer. Type imports count too.
   22 (C-32, C-42): a market file with data other than synthetic anywhere in the repository fails the tests, and so CI. A line
      that names a rulebook or one of its clauses carries the public address (https), the clause number and the date the owner
      read it, all on that line; a rule of our own names no clause.
   A test that needs a public market file builds it in code, never as a literal: the search reads the tests too. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const MARKET = 'src/programs/market/';
const SELF = 'tests/market-repo.cjs'; // holds the patterns of the clause search below

/** The files of the repository: path → bytes. Packages, build output, git data and local env files are not part of it. */
const SKIP = /^(?:\.git|node_modules|\.next|out|build|coverage|\.vercel|supabase\/\.temp)$|(?:^|\/)\.env(?!\.example$)[^/]*$/;
let cached;
function repository() {
  if (cached) return cached;
  cached = new Map();
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = path.posix.join(dir, entry.name);
      if (SKIP.test(file)) continue;
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) cached.set(file, fs.readFileSync(path.join(root, file)));
    }
  })('');
  return cached;
}

// --- 16 ----------------------------------------------------------------------------------------------------------------

const CODE = /\.(?:tsx?|jsx?|[cm][jt]s)$/;
/** Code files of src: path → text. `overrides` adds or replaces files (probes). */
function sources(overrides = {}) {
  const files = {};
  for (const [file, bytes] of repository()) if (file.startsWith('src/') && CODE.test(file)) files[file] = bytes.toString('utf8');
  return { ...files, ...overrides };
}
/** Every module a file names: import and export from, import(), require(), type imports (TypeScript's own scanner). */
const specifiers = text => ts.preProcessFile(text, true, true).importedFiles.map(reference => reference.fileName);
/** The source file a specifier names, or null for a package or a file that is not code. */
function resolve(files, from, spec) {
  if (!spec.startsWith('@/') && !spec.startsWith('.')) return null;
  const base = spec.startsWith('@/') ? 'src/' + spec.slice(2) : path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
  return [base, ...extensions.map(ext => base + ext), ...extensions.map(ext => `${base}/index${ext}`)].find(file => Object.hasOwn(files, file)) ?? null;
}
/** The route list as data (it may import nothing). */
function routes(text) {
  const { outputText } = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => { throw new Error('the route list imports ' + name); }, fixture, fixture.exports);
  return fixture.exports.ROUTES;
}
/**
 * What the site serves without sign-in: the proxy, every page, layout and metadata file of src/app outside the signed-in
 * workspace, and the route handlers the route list marks public. Derived from the folders, so a new public page is in.
 */
function publicEntries(files) {
  const open = new Set(routes(files['src/app/routes.manifest.ts']).filter(row => row.access === 'public').map(row => row.path));
  return Object.keys(files).filter(file => {
    if (file === 'src/proxy.ts') return true;
    if (!file.startsWith('src/app/') || file.startsWith('src/app/[lang]/(workspace)/')) return false;
    if (!/\/route\.[cm]?[jt]sx?$/.test(file)) return !file.startsWith('src/app/api/');
    return open.has('/' + file.slice('src/app/'.length).split('/').slice(0, -1).filter(part => !/^\(.*\)$/.test(part)).join('/'));
  });
}
/** Every file the entries import, at any depth. */
function reached(files, entries) {
  const seen = new Set(entries), queue = [...entries];
  while (queue.length) {
    const file = queue.shift();
    for (const spec of specifiers(files[file])) {
      const target = resolve(files, file, spec);
      if (target && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  return seen;
}
const marketReached = files => [...reached(files, publicEntries(files))].filter(file => file.startsWith(MARKET));
const NETWORK_CALL = /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b/;
const NETWORK_MODULE = /^(?:node:)?(?:http|https|http2|net|tls|dgram|dns|child_process)(?:\/|$)|^undici$|^@\/lib\/outbound$/;

test('16: the market folder makes no network call; nothing the site serves without sign-in reaches it (C-25, C-29)', () => {
  const files = sources();
  const market = Object.keys(files).filter(file => file.startsWith(MARKET));
  assert.ok(market.length >= 3, `the market folder holds ${market.length} code files`);
  for (const file of market) {
    assert.doesNotMatch(files[file], NETWORK_CALL, file);
    for (const spec of specifiers(files[file])) assert.doesNotMatch(spec, NETWORK_MODULE, `${file} imports ${spec}`);
  }
  const entries = publicEntries(files);
  for (const file of ['src/proxy.ts', 'src/app/[lang]/layout.tsx', 'src/app/[lang]/(site)/page.tsx', 'src/app/[lang]/(report)/report/[id]/page.tsx',
    'src/app/[lang]/(report)/report/[id]/pdf/route.ts', 'src/app/api/check/route.ts']) assert.ok(entries.includes(file), `${file} is a public entry`);
  assert.ok(!entries.some(file => file.startsWith('src/app/[lang]/(workspace)/') || file === 'src/app/api/cases/route.ts'));
  const all = reached(files, entries);
  assert.deepEqual([...all].filter(file => file.startsWith(MARKET)), []);
  console.log(`market: ${entries.length} public entry files reach ${all.size} files, none in ${MARKET}`);
});

test('probe 16: market code reached directly, through shared code, by import() or a type import is caught; so are network calls', () => {
  const files = sources();
  const page = 'src/app/[lang]/(site)/page.tsx';
  const report = 'src/app/[lang]/(report)/report/[id]/pdf/route.ts';
  assert.deepEqual(marketReached({ ...files, [page]: files[page] + '\nimport "@/programs/market/contract";\n' }), [`${MARKET}contract.ts`]);
  assert.deepEqual(marketReached({ ...files, 'src/shared/probe.ts': 'export { readBundle } from "@/programs/market/import";\n',
    [report]: files[report] + '\nexport { readBundle } from "@/shared/probe";\n' }).sort(), [`${MARKET}contract.ts`, `${MARKET}import.ts`]);
  assert.ok(marketReached({ ...files, [page]: files[page] + '\nconst later = () => import("@/programs/market/signal");\n' }).includes(`${MARKET}signal.ts`));
  assert.ok(marketReached({ ...files, [page]: files[page] + '\nimport type { Bundle } from "@/programs/market/import";\n' }).includes(`${MARKET}import.ts`));
  // A signed-in page may import it: the workspace is not public.
  assert.deepEqual(marketReached({ ...files, 'src/app/[lang]/(workspace)/market/page.tsx': 'import "@/programs/market/contract";\n' }), []);
  for (const call of ['await fetch(url)', 'fetch (url)', 'new WebSocket(url)', 'navigator.sendBeacon(url)']) assert.match(call, NETWORK_CALL);
  for (const spec of ['node:https', 'http', 'node:net', 'undici', '@/lib/outbound', 'node:dns/promises']) assert.match(spec, NETWORK_MODULE);
  for (const spec of ['node:crypto', '@/lib/zod', './contract']) assert.doesNotMatch(spec, NETWORK_MODULE);
});

// --- 22 ----------------------------------------------------------------------------------------------------------------

/**
 * Market files whose data is not synthetic (C-32): a line that is a market header with another kind, basis or venue, and in a
 * file that names the format in any layout, a `dataKind` other than synthetic. Returns the files that hold a market header.
 */
function marketFiles(files) {
  const checked = [], found = [];
  for (const [file, bytes] of files) {
    if (!bytes.includes('market-bundle/')) continue;
    const text = bytes.toString('utf8');
    text.split('\n').forEach((line, index) => {
      let value;
      try { value = JSON.parse(line); } catch { return; }
      if (value === null || typeof value !== 'object' || typeof value.contract !== 'string' || !value.contract.startsWith('market-bundle/')) return;
      if (!checked.includes(file)) checked.push(file);
      if (value.dataKind !== 'synthetic' || value.basis !== 'synthetic' || typeof value.venue !== 'string' || !value.venue.startsWith('syn-')) found.push(`${file}:${index + 1}`);
    });
    for (const [, kind] of text.matchAll(/"dataKind"\s*:\s*"([^"]*)"/g)) if (kind !== 'synthetic') found.push(`${file}: dataKind ${kind}`);
  }
  return { checked, found };
}

/** A line names a rulebook or a clause of one: VARA and its rulebook site, MiCA, Regulation 2025/885, EUR-Lex, VARA clause ids. */
const NAMES_CLAUSE = /\bVARA\b|\bMiCA\b|2025\/885|rulebooks\.vara\.ae|eur-lex\.europa\.eu|\b[HJ]\.\d(?:\s?\([a-g]\)|\.[a-g])?(?![\w.])|\bPart\s+VIII\b/;
const ADDRESS = /https:\/\/[^\s"'`<>]+/;
const CLAUSE = /\b[A-J]\.\d+\b|\b(?:Art(?:icle)?\.?)\s*\d+|ст\.\s*\d+|\bPart\s+[IVX]+\b/;
const READ_ON = /\b20\d\d-[01]\d-[0-3]\d\b/;
/** Lines that name a clause without its address, number and reading date (C-42). Binary files and this file are skipped. */
function unsourced(files) {
  const found = [];
  for (const [file, bytes] of files) {
    if (file === SELF || bytes.includes(0)) continue;
    bytes.toString('utf8').split('\n').forEach((line, index) => {
      if (NAMES_CLAUSE.test(line) && !(ADDRESS.test(line) && CLAUSE.test(line) && READ_ON.test(line))) found.push(`${file}:${index + 1}`);
    });
  }
  return found;
}

test('22: no market file with public data anywhere in the repository; the invented file is synthetic (C-32)', () => {
  const { checked, found } = marketFiles(repository());
  assert.deepEqual(found, [], 'a market export with public data is in the repository: remove it, it must never be committed');
  assert.ok(checked.includes('data/market/invented.ndjson'), 'the search reads the invented file');
});

test('probe 22: a public market file is found whatever its layout; a synthetic one passes (C-32)', () => {
  const header = { contract: 'market-bundle/1', dataKind: 'public', basis: 'binance_api', venue: 'spot-demo' };
  const files = new Map([
    ['export/public.ndjson', Buffer.from(JSON.stringify(header) + '\n')],
    ['export/pretty.json', Buffer.from(JSON.stringify(header, null, 2))],
    ['export/basis.ndjson', Buffer.from(JSON.stringify({ ...header, dataKind: 'synthetic' }) + '\n')],
    ['export/venue.ndjson', Buffer.from(JSON.stringify({ ...header, dataKind: 'synthetic', basis: 'synthetic' }) + '\n')],
    ['export/fine.ndjson', Buffer.from(JSON.stringify({ ...header, dataKind: 'synthetic', basis: 'synthetic', venue: 'syn-demo' }) + '\n')],
    ['notes/other.json', Buffer.from(JSON.stringify({ dataKind: 'public' }))],
  ]);
  assert.deepEqual(marketFiles(files), {
    checked: ['export/public.ndjson', 'export/basis.ndjson', 'export/venue.ndjson', 'export/fine.ndjson'],
    found: ['export/public.ndjson:1', 'export/public.ndjson: dataKind public', 'export/pretty.json: dataKind public', 'export/basis.ndjson:1', 'export/venue.ndjson:1'],
  });
});

test('22: every line that names a rulebook clause carries its https address, the clause and the date it was read (C-42)', () => {
  assert.deepEqual(unsourced(repository()), []);
});

test('probe 22: a clause named without its address, number or date fails; a full reference passes (C-42)', () => {
  const lines = [
    'export const TYPOLOGY = ["H.1.a"];',
    '// VARA Part VIII H.1 (a): https://rulebooks.vara.ae/rulebook/h-market-manipulation',
    '// https://rulebooks.vara.ae/rulebook/h-market-manipulation read 2026-12-20',
    'STOR form of Regulation 2025/885, Art. 6(2), read 2026-12-20',
    '{ code: "H.1.a", clause: "VARA Regulations, Part VIII, H.1 (a)", url: "https://rulebooks.vara.ae/rulebook/h-market-manipulation", read: "2026-12-20" }',
    '{ clause: "Delegated Regulation (EU) 2025/885, Art. 6(2)", url: "https://eur-lex.europa.eu/eli/reg_del/2025/885/oj", read: "2026-12-20" }',
    '{ code: "VOL-01", source: "own" }',
    'const version = "1.2.3"; const file = "H.png";',
  ];
  const files = new Map([['src/programs/market/probe.ts', Buffer.from(lines.join('\n'))]]);
  assert.deepEqual(unsourced(files), [1, 2, 3, 4].map(line => `src/programs/market/probe.ts:${line}`));
});
