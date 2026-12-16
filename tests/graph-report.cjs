/* The report inside the graph (wave G2, 05-app.md §д, ADR-046): the threat rows TA-1, TA-3, TA-4, TA-6 and TA-7, read from
   the text of the PDF itself. The composition is the `graphReport` block of the case document; every text passes
   untrustedText (C-15) and the PDF holds plain text only (C-16). Personal list matches never reach the file (C-33). */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const ts = require('typescript');
const { createHash } = require('node:crypto');

const root = path.join(__dirname, '..');
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');
/** The text PostgreSQL prints for a jsonb value, as core_sha256 hashes it: keys by length, then bytes. */
const jsonbText = value => value === null || typeof value !== 'object' ? JSON.stringify(value)
  : Array.isArray(value) ? `[${value.map(jsonbText).join(', ')}]`
  : `{${Object.keys(value).filter(key => value[key] !== undefined)
    .sort((a, b) => Buffer.byteLength(a) - Buffer.byteLength(b) || Buffer.compare(Buffer.from(a), Buffer.from(b)))
    .map(key => `${JSON.stringify(key)}: ${jsonbText(value[key])}`).join(', ')}}`;

/** Source modules with their real imports; modules named in `stubs` are replaced. */
function sources(stubs) {
  const loaded = new Map();
  function load(file) {
    const target = [file, file + '.ts', file + '.tsx', path.join(file, 'index.ts')].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!target) throw new Error('No source for ' + file);
    if (!loaded.has(target)) {
      const fixture = { exports: {} };
      loaded.set(target, fixture.exports);
      const { outputText } = ts.transpileModule(fs.readFileSync(target, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
      });
      new Function('require', 'module', 'exports', outputText)(name => Object.hasOwn(stubs, name) ? stubs[name]
        : name.startsWith('@/') ? load(path.join(root, 'src', name.slice(2)))
          : name.startsWith('.') ? load(path.resolve(path.dirname(target), name)) : require(name), fixture, fixture.exports);
    }
    return loaded.get(target);
  }
  return file => load(path.join(root, file));
}

/* ---- The text of a PDF by pages, without outside tools: inflate the streams, read each font's ToUnicode map and decode the
   strings of every page's content, one line per text line (y), runs in x order. Enough for the PDFs react-pdf writes. ---- */
function pdfObjects(buffer) {
  const source = buffer.toString('latin1'), objects = new Map();
  const start = /(\d+)\s+(\d+)\s+obj\b/g;
  let match;
  while ((match = start.exec(source))) {
    const from = match.index + match[0].length, end = source.indexOf('endobj', from);
    if (end < 0) break;
    const body = source.slice(from, end), at = body.indexOf('stream');
    let dict = body, stream = null;
    if (at >= 0) {
      dict = body.slice(0, at);
      let first = from + at + 6;
      if (source[first] === '\r') first++;
      if (source[first] === '\n') first++;
      const length = Number((dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/) || [])[1]);
      stream = buffer.subarray(first, Number.isFinite(length) ? first + length : source.lastIndexOf('endstream', end));
      if (/\/FlateDecode/.test(dict)) stream = zlib.inflateSync(stream);
    }
    objects.set(Number(match[1]), { dict, stream });
    start.lastIndex = end;
  }
  return objects;
}
function toUnicode(text) {
  const map = new Map();
  let width = 2;
  const hex = value => parseInt(value, 16);
  const chars = value => { value = value.replace(/\s/g, ''); let out = ''; for (let i = 0; i + 4 <= value.length; i += 4) out += String.fromCharCode(hex(value.slice(i, i + 4))); return out; };
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, code, value] of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F\s]+)>/g)) { width = code.length / 2; map.set(hex(code), chars(value)); }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, low, high, rest] of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F\s]+>|\[[^\]]*\])/g)) {
      width = low.length / 2;
      if (rest.startsWith('[')) [...rest.matchAll(/<([0-9a-fA-F\s]+)>/g)].forEach((item, i) => map.set(hex(low) + i, chars(item[1])));
      else {
        const base = rest.slice(1, -1).replace(/\s/g, '');
        for (let code = hex(low); code <= hex(high); code++) map.set(code, chars(base.slice(0, -4) + (hex(base.slice(-4)) + code - hex(low)).toString(16).padStart(4, '0')));
      }
    }
  }
  return { map, width };
}
const reference = (dict, key) => Number((dict.match(new RegExp('/' + key + '\\s+(\\d+)\\s+\\d+\\s+R')) || [])[1]);
function pdfPages(buffer) {
  const objects = pdfObjects(buffer);
  const fonts = new Map([...objects].filter(([, item]) => /\/Type\s*\/Font\b/.test(item.dict)).map(([number, item]) => {
    const map = objects.get(reference(item.dict, 'ToUnicode'))?.stream;
    return [number, map ? toUnicode(map.toString('latin1')) : null];
  }));
  const multiply = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
  return [...objects.values()].filter(item => /\/Type\s*\/Page\b/.test(item.dict)).map(page => {
    const resources = objects.get(reference(page.dict, 'Resources'))?.dict ?? page.dict;
    const fontDict = (resources.match(/\/Font\s*<<([\s\S]*?)>>/) || [])[1] ?? objects.get(reference(resources, 'Font'))?.dict ?? '';
    const names = new Map([...fontDict.matchAll(/\/([\w.+-]+)\s+(\d+)\s+\d+\s+R/g)].map(([, name, number]) => [name, fonts.get(Number(number))]));
    const contents = (page.dict.match(/\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/) || [])[1] ?? '';
    const ops = Buffer.concat([...contents.matchAll(/(\d+)\s+\d+\s+R/g)].map(([, number]) => objects.get(Number(number))?.stream).filter(Boolean)).toString('latin1');
    let ctm = [1, 0, 0, 1, 0, 0], tm = ctm, line = ctm, leading = 0, font = null, list = null;
    const stack = [], runs = [], args = [];
    const decode = hex => { let out = ''; for (let i = 0; font && i + font.width * 2 <= hex.length; i += font.width * 2) out += font.map.get(parseInt(hex.slice(i, i + font.width * 2), 16)) ?? ''; return out; };
    const show = text => { if (text) { const m = multiply(tm, ctm); runs.push({ x: m[4], y: m[5], text }); } };
    for (const [, name, hex, literal, open, close, number, op] of ops.matchAll(/\/([^\s/[\]<>()]+)|<([0-9a-fA-F\s]*)>|\(((?:\\[\s\S]|[^\\)])*)\)|(\[)|(\])|([-+]?\d*\.?\d+)|([A-Za-z'"*]+\*?)/g)) {
      const value = name !== undefined ? { name } : hex !== undefined ? { hex: hex.replace(/\s/g, '') } : literal !== undefined ? { literal } : number !== undefined ? Number(number) : undefined;
      if (open) { list = []; continue; }
      if (close) { args.push(list); list = null; continue; }
      if (value !== undefined) { (list ?? args).push(value); continue; }
      if (list) continue;
      const a = args.splice(0);
      if (op === 'q') stack.push(ctm);
      else if (op === 'Q') ctm = stack.pop() ?? ctm;
      else if (op === 'cm' && a.length === 6) ctm = multiply(a, ctm);
      else if (op === 'BT') tm = line = [1, 0, 0, 1, 0, 0];
      else if (op === 'Tm' && a.length === 6) tm = line = a;
      else if (op === 'Td' || op === 'TD') { if (op === 'TD') leading = -a[1]; tm = line = multiply([1, 0, 0, 1, a[0], a[1]], line); }
      else if (op === 'TL') leading = a[0];
      else if (op === 'T*') tm = line = multiply([1, 0, 0, 1, 0, -leading], line);
      else if (op === 'Tf') font = names.get(a[0]?.name) ?? null;
      else if (op === 'Tj') show(a.at(-1)?.hex !== undefined ? decode(a.at(-1).hex) : '');
      else if (op === 'TJ') show((a[0] ?? []).map(item => typeof item === 'number' ? (item < -200 ? ' ' : '') : item.hex !== undefined ? decode(item.hex) : '').join(''));
    }
    const rows = new Map();
    for (const run of runs) { const key = Math.round(run.y); rows.set(key, [...rows.get(key) ?? [], run]); }
    return [...rows.keys()].sort((a, b) => b - a).map(key => rows.get(key).sort((a, b) => a.x - b.x).map(run => run.text).join(' ').replace(/\s+/g, ' ').trim()).join('\n');
  });
}

/* ---- Fixtures: a synthetic TRON case. Addresses have the TRON shape only; none is a real wallet. ---- */
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const tronAddress = n => { let out = ''; do { out = ALPHABET[n % 58] + out; n = Math.floor(n / 58); } while (n); return 'T' + out.padStart(33, 'A'); };
const txHash = n => n.toString(16).padStart(64, '0');
const caseId = 'c4bd34cd-cd40-4507-973c-4f21adaf8901';
const stamp = '2026-11-29T10:00:00.000Z';
const rootAddress = tronAddress(1);
const MARK = 'Рабочий документ автора. Это не публичный отчёт Nexus и не юридическое заключение.';
/** Text runs of one line are joined with spaces; a check of exact letters reads the text without white space. */
const squeeze = text => text.replace(/\s+/g, '');

/** A case of one checked address and `peers` counterparties; `transfers(i)` is the number of transfers to peer i. */
function caseDocument({ peers = 3, transfers = () => 1, ...extra } = {}) {
  const list = Array.from({ length: peers }, (_, i) => tronAddress(100 + i));
  let count = 0;
  const edges = list.map((peer, i) => ({
    id: 'e' + i, source: 'a:' + rootAddress, target: 'a:' + peer, kind: 'transfer', direction: 'out', asset: 'USDT',
    transactions: Array.from({ length: transfers(i) }, () => {
      count++;
      return { txId: txHash(count), timestamp: Date.parse(stamp) - count * 60_000, amount: 50 + count, amountUnits: String((50 + count) * 1_000_000) };
    }),
  }));
  const short = address => `${address.slice(0, 5)}…${address.slice(-5)}`;
  const graph = {
    nodes: [{ id: 'a:' + rootAddress, type: 'address', label: short(rootAddress), address: rootAddress, risk: 'high', x: 0, y: 0 },
      ...list.map((peer, i) => ({ id: 'a:' + peer, type: 'wallet', label: i === 0 ? 'Fixture Exchange' : short(peer), address: peer, risk: 'none',
        x: 220 + (i % 10) * 40, y: Math.floor(i / 10) * 60 }))],
    edges, width: 1000, height: 620,
    assessments: [{ address: rootAddress, chain: 'tron', generatedAt: stamp, methodologyVersion: 'tron-v2', level: 'high', score: 82, complete: true,
      quality: { complete: true, sources: [{ id: 'ofac_sdn', status: 'checked' }, { id: 'tether_blacklist', status: 'checked' }] } }],
  };
  return {
    title: 'Fixture case', notes: 'Relay notes stay out of the graph report', addresses: [{ chain: 'tron', address: rootAddress }],
    snapshots: [{ id: 'c4bd34cd-cd40-4507-973c-4f21adaf8902', chain: 'tron', address: rootAddress, checkedAt: stamp, graph }],
    positions: { ['a:' + rootAddress]: { x: 0, y: 0 } }, ...extra,
  };
}
const caseView = (document, version = 3) => ({
  item: { id: caseId, title: document.title, current_version: version, updated_at: stamp }, version, versionCreatedAt: stamp, document, history: [],
  sha256: sha256(jsonbText(document)),
});

let modules;
test.before(async () => {
  const load = sources({ 'server-only': {}, '@react-pdf/renderer': await import('@react-pdf/renderer') });
  modules = { report: load('src/core/cases/graph-report.ts'), document: load('src/core/cases/GraphReportDocument.tsx'), renderer: await import('@react-pdf/renderer') };
});
/** The case as the dossier route reads it for every format (core test 7): here a case in work. */
const openDecision = { status: 'in_work', archived: false, priority: 'normal', dueAt: null };
async function render(view, lang = 'ru', decision = openDecision) {
  const content = modules.document.graphReportContent(view, lang, decision);
  const bytes = await modules.renderer.renderToBuffer(modules.document.GraphReportDocument({ content }));
  return { content, bytes, pages: pdfPages(bytes) };
}

test('TA-1: the author mark on every page, the public check named with its date, and the file name of a graph report', async () => {
  const document = caseDocument({ peers: 40, transfers: () => 4, annotations: [{ id: 'c4bd34cd-cd40-4507-973c-4f21adaf8903', text: 'Вывод о цепочке', x: 0, y: 0 }],
    graphReport: { title: 'Отчёт по цепочке', conclusion: 'Средства прошли через биржу.\nВторой абзац вывода.', nodes: 'visible', notes: true, transfers: true } });
  const { pages } = await render(caseView(document));
  assert.ok(pages.length >= 3, `pages: ${pages.length}`);
  for (const [index, page] of pages.entries()) assert.ok(page.includes(MARK), `the mark is missing on page ${index + 1}`);
  const text = pages.join('\n');
  assert.match(text, /Nexus\. Отчёт по графу/);
  assert.match(text, /Публичная проверка на дату 2026-11-29 · Высокий риск, балл 82 из 100 · методика tron-v2/);
  assert.match(text, /Вывод автора/);
  assert.match(text, /Средства прошли через биржу\./);
  assert.match(text, /Последовательность переводов\. Это не доказывает, что это те же деньги\./);
  // The report has no score of its own; the only score is the saved public one, and the Relay notes are not on the graph.
  assert.equal(text.match(/балл \d+/g).length, 1);
  assert.doesNotMatch(text, /общий балл|балл графа|Relay notes/i);
  assert.equal(modules.report.graphReportFilename(caseId, 3), `nexus-graph-report-${caseId}-v3.pdf`);
  const english = await render(caseView(document), 'en');
  for (const page of english.pages) assert.ok(page.includes('Author\'s working document. This is not a public Nexus report and not a legal opinion.'));
  assert.match(english.pages.join('\n'), /Public check as of 2026-11-29/);
});

test('TA-3: personal list matches never reach the PDF; one function cuts them from the version before drawing', async () => {
  const personal = [{ chain: 'tron', address: tronAddress(100), category: 'blocked', label: 'Личная метка Ворон', reason: 'Своя причина Сокол',
    source: 'manual', listId: 'c4bd34cd-cd40-4507-973c-4f21adaf8904', listName: 'Мой список Филин', scope: 'counterparty', updated_at: stamp }];
  const document = caseDocument({ deepChecks: [{ id: 'c4bd34cd-cd40-4507-973c-4f21adaf8905', chain: 'tron', address: rootAddress, score: 82, level: 'high',
    verdict: 'risky', flags: [], generatedAt: stamp, counterparties: [], evidence: [], complete: true, personalMatches: personal }] });
  document.snapshots[0].graph.personalMatches = personal;
  const cut = modules.document.withoutPersonalMatches(document);
  assert.doesNotMatch(JSON.stringify(cut), /personalMatches|Ворон|Филин|Сокол/);
  assert.ok(JSON.stringify(document).includes('Ворон'), 'the version itself is not changed');
  const { content, pages } = await render(caseView(document));
  assert.doesNotMatch(JSON.stringify(content), /Ворон|Филин|Сокол|personalMatches/);
  assert.doesNotMatch(pages.join('\n'), /Ворон|Филин|Сокол|Личная метка|Мой список/);
  // The source of the builder calls the cutting function first, on the whole document.
  const builder = fs.readFileSync(path.join(root, 'src/core/cases/GraphReportDocument.tsx'), 'utf8');
  assert.match(builder, /const document: CaseDocument = withoutPersonalMatches\(view\.document\);/);
});

test('TA-4: hostile text in a note, a group name, a node name and the composition stays plain text', async () => {
  const hostile = 'Закрыть ) Tj ET BT /F1 99 Tf (вставка ‮реверс‬ <script>alert(1)</script> javascript:alert(1) https://evil.example/x\nвторая\r\nстрока \u0000\u0007звонок';
  const make = text => caseDocument({ peers: 4,
    annotations: [{ id: 'c4bd34cd-cd40-4507-973c-4f21adaf8906', text: text.slice(0, 240), x: 10, y: 10,
      hypothesis: { from: rootAddress, to: tronAddress(101) } }],
    groups: [{ id: 'c4bd34cd-cd40-4507-973c-4f21adaf8907', name: text.slice(0, 60), color: 'teal', members: ['a:' + tronAddress(100), 'a:' + tronAddress(101)] }],
    nodeViews: { ['a:' + tronAddress(102)]: { label: text.slice(0, 60), note: text } },
    nodeColors: { ['a:' + tronAddress(103)]: 'plum' },
    graphReport: { title: text.slice(0, 100), conclusion: text, nodes: 'visible', notes: true, transfers: true } });
  const plain = await render(caseView(make('x'.repeat(hostile.length))));
  const evil = await render(caseView(make(hostile)));
  const forbidden = /\/(?:URI|JavaScript|JS|Launch|Annots|OpenAction|EmbeddedFile|XObject|AcroForm|SubmitForm)\b/;
  const types = bytes => [...new Set([...pdfObjects(bytes).values()].flatMap(item => [...item.dict.replace(/\((?:\\[\s\S]|[^\\()])*\)/g, '()')
    .matchAll(/\/Type\s*\/(\w+)/g)].map(match => match[1])))].sort();
  for (const { bytes } of [plain, evil]) {
    for (const item of pdfObjects(bytes).values()) assert.doesNotMatch(item.dict.replace(/\((?:\\[\s\S]|[^\\()])*\)/g, '()'), forbidden);
  }
  assert.deepEqual(types(evil.bytes), types(plain.bytes));
  const text = evil.pages.join(' ');
  // The operators and the markup are drawn as letters; direction marks, control characters and line breaks are gone.
  assert.ok(squeeze(text).includes(squeeze('Закрыть ) Tj ET BT /F1 99 Tf (вставка реверс <script>alert(1)</script> javascript:alert(1) https://evil.example/x')));
  assert.doesNotMatch(text, /[‪-‮⁦-⁩\u0000-\u0008]/);
  assert.doesNotMatch(JSON.stringify(evil.content), /\\n|\\r|\\u202e|\\u0000/i);
  assert.match(text, /гипотеза автора/);
});

test('TA-6: a graph at the limits builds whole; past them the PDF is cut with a caption, not an error', async () => {
  const notes = count => Array.from({ length: count }, (_, i) => ({ id: `c4bd34cd-cd40-4507-973c-${String(i).padStart(12, '0')}`, text: 'Заметка ' + i, x: i, y: i }));
  // 1 checked address and 149 counterparties = 150 nodes; 500 transfers; 24 notes.
  const limit = caseDocument({ peers: 149, transfers: i => i < 10 ? 50 : 0, annotations: notes(24) });
  const started = Date.now();
  const atLimit = await render(caseView(limit));
  const seconds = (Date.now() - started) / 1000;
  assert.deepEqual(atLimit.content.nodes, { shown: 150, total: 150, graph: 150 });
  assert.equal(atLimit.content.transfers.rows.length, 500);
  assert.equal(atLimit.content.transfers.total, 500);
  assert.equal(atLimit.content.notes.rows.length, 24);
  assert.doesNotMatch(atLimit.pages.join('\n'), /Показан[оы] \d+ из/);
  for (const page of atLimit.pages) assert.ok(page.includes(MARK));
  console.log(`graph report at the limits: ${atLimit.pages.length} pages, ${(atLimit.bytes.length / 1024).toFixed(0)} KiB, ${seconds.toFixed(1)} s`);
  // 170 nodes, 620 transfers among the first nodes, 30 notes (more than a valid version holds).
  const over = caseDocument({ peers: 169, transfers: i => i < 10 ? 62 : 0, annotations: notes(30) });
  const cut = await render(caseView(over));
  assert.deepEqual(cut.content.nodes, { shown: 150, total: 170, graph: 170 });
  assert.equal(cut.content.transfers.rows.length, 500);
  assert.equal(cut.content.transfers.total, 620);
  assert.equal(cut.content.notes.rows.length, 24);
  const text = cut.pages.join('\n');
  assert.match(text, /Показано 150 из 170 узлов/);
  assert.match(text, /Показаны 500 из 620/);
  assert.match(text, /Показано 24 из 30/);
  // A chosen list of nodes is cut the same way and keeps its order of the graph.
  // The checked address and the connected nodes stay; the cut takes nodes without connections first.
  assert.ok(cut.content.scheme.nodes.some(node => node.id === 'a:' + rootAddress));
  assert.equal(cut.content.scheme.edges.length, 10);
  const { ids, total } = modules.report.graphReportNodes(over.snapshots[0].graph, { ['a:' + tronAddress(100)]: { hidden: true } }, { nodes: 'visible' });
  assert.equal(ids.length, 150);
  assert.equal(total, 169);
  assert.ok(!ids.includes('a:' + tronAddress(100)));
});

test('TA-7: the PDF names the version and carries its SHA-256; a changed document gives another sum in the header', async () => {
  const first = caseDocument();
  const view = caseView(first);
  const a = await render(view);
  assert.equal(a.content.sha256, sha256(jsonbText(first)));
  assert.ok(squeeze(a.pages[0]).includes(squeeze(`SHA-256 версии · ${a.content.sha256}`)));
  assert.match(a.pages[0], new RegExp(`Кейс · ${caseId}`));
  assert.match(a.pages[0], /Версия 3 · 2026-11-29 10:00 UTC/);
  const changed = { ...first, annotations: [{ id: 'c4bd34cd-cd40-4507-973c-4f21adaf8908', text: 'Новая заметка', x: 0, y: 0 }] };
  const b = await render(caseView(changed, 4));
  assert.notEqual(b.content.sha256, a.content.sha256);
  assert.ok(squeeze(b.pages[0]).includes(squeeze(`SHA-256 версии · ${sha256(jsonbText(changed))}`)));
  assert.ok(!squeeze(b.pages.join('')).includes(a.content.sha256));
  // The same version always gives the same content: nothing in it depends on the moment of the download.
  assert.deepEqual(modules.document.graphReportContent(view, 'ru', openDecision), a.content);
});

test('core 7: the graph report prints the case as it is now and, for a closed case, its decision row, like every export', async () => {
  const view = caseView(caseDocument());
  const open = await render(view);
  for (const value of ['Решение по кейсу', 'Состояние · В работе', 'Важность · Обычная', 'Срок · не задан']) assert.ok(squeeze(open.pages[0]).includes(squeeze(value)), value);
  const closed = await render(view, 'ru', { ...openDecision, status: 'closed', disposition: 'suspicion', codeList: 2, approval: 'self',
    reason: 'Средства дошли до санкционного\u202E сервиса за два перехода', decidedAt: stamp, seq: 7 });
  for (const value of ['Состояние · Закрыт', 'Код закрытия · Обоснованное подозрение (suspicion, список кодов 2)', 'Решение · одобрено автором',
    'Причина · Средства дошли до санкционного сервиса за два перехода', 'Закрыт · 2026-11-29 10:00 UTC · строка журнала 7']) {
    assert.ok(squeeze(closed.pages[0]).includes(squeeze(value)), value);
  }
  assert.ok(!closed.content.decision.flat().join('').includes('\u202E'), 'direction marks are cut from the reason');
  const english = await render(view, 'en', { ...openDecision, status: 'closed', disposition: 'suspicion', codeList: 2, approval: 'self' });
  assert.ok(squeeze(english.pages[0]).includes(squeeze('Decision · approved by the author')));
});

test('the composition block: one schema, untrusted text cleaned, at most 150 known nodes, unknown ones dropped', () => {
  const { caseGraphReport, reportOnGraph, defaultGraphReport, graphReportNodes, sameGraphReport, GRAPH_REPORT_LIMITS } = modules.report;
  assert.deepEqual(GRAPH_REPORT_LIMITS, { nodes: 150, transfers: 500, notes: 24, title: 100, conclusion: 2000 });
  const parsed = caseGraphReport.parse({ title: '  Отчёт‮\u0007  по\nграфу ', conclusion: 'Вывод', nodes: ['a:' + rootAddress], notes: false, transfers: true });
  assert.equal(parsed.title, 'Отчёт по графу');
  const id = n => 'a:' + tronAddress(n);
  for (const bad of [
    { title: 'x'.repeat(101) }, { conclusion: 'x'.repeat(2001) }, { nodes: [] }, { nodes: Array.from({ length: 151 }, (_, i) => id(i)) },
    { nodes: [id(1), id(1)] }, { nodes: ['group:c4bd34cd-cd40-4507-973c-4f21adaf8909'] }, { nodes: ['a:' + 'x'.repeat(300)] }, { nodes: 'all' },
    { notes: 'yes' },
  ]) assert.equal(caseGraphReport.safeParse({ title: 'T', conclusion: '', nodes: 'visible', notes: true, transfers: true, ...bad }).success, false, JSON.stringify(bad).slice(0, 80));
  assert.equal(caseGraphReport.safeParse({ title: 'T', conclusion: '', nodes: Array.from({ length: 150 }, (_, i) => id(i)), notes: true, transfers: true }).success, true);
  assert.deepEqual(defaultGraphReport('Кейс‮'), { title: 'Кейс', conclusion: '', nodes: 'visible', notes: true, transfers: true });
  const known = new Set([id(1), id(2)]);
  assert.deepEqual(reportOnGraph({ ...parsed, nodes: [id(2), id(9)] }, known).nodes, [id(2)]);
  assert.equal(reportOnGraph({ ...parsed, nodes: [id(9)] }, known).nodes, 'visible');
  assert.equal(reportOnGraph(undefined, known), undefined);
  // «Все видимые» are the nodes the owner did not hide.
  const nodes = [{ id: id(1) }, { id: id(2) }, { id: id(3) }];
  assert.deepEqual(graphReportNodes({ nodes, edges: [] }, { [id(2)]: { hidden: true } }, { nodes: 'visible' }), { ids: [id(1), id(3)], total: 2 });
  assert.ok(sameGraphReport({ ...parsed, nodes: [id(1)] }, { ...parsed, nodes: [id(1)] }));
  assert.ok(!sameGraphReport({ ...parsed, nodes: [id(1)] }, { ...parsed, nodes: [id(2)] }));
  assert.ok(!sameGraphReport(parsed, undefined));
});
