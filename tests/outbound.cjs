/* One module for every outbound request of the server, with constant addresses (S1-10; 00-security.md, C-29). */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const MODULE = 'src/lib/outbound.ts';
// Browser code may call fetch: it runs with the visitor's own network, not the server's.
const BROWSER = {
  'src/lib/api/client.ts': 'requests of the signed-in browser to this site\'s /api/',
  'src/components/GraphPeerLinks.tsx': 'browser request to /api/graph/peer-links',
  'src/lib/risk/personal-profile.ts': 'browser request to Supabase Auth; the file goes in D1a',
};
const sources = [];
const walk = dir => {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const file = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) sources.push({ file, text: fs.readFileSync(path.join(root, file), 'utf8') });
  }
};
walk('src');
const browser = ({ file, text }) => /^\s*["']use client["']/.test(text) || Object.hasOwn(BROWSER, file);

test('server code calls fetch only inside the outbound module', () => {
  const calls = sources.filter(({ text }) => /\bfetch\(/.test(text));
  assert.deepEqual(calls.filter(source => source.file !== MODULE && !browser(source)).map(({ file }) => file), []);
  for (const file of Object.keys(BROWSER)) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(text, /\bfetch\(/, `${file} no longer calls fetch: remove it from the list`);
    assert.doesNotMatch(text, /server-only|@\/lib\/outbound/, `${file} is browser code`);
  }
});

test('addresses are constants: no environment value in the module, no address override anywhere', () => {
  const text = fs.readFileSync(path.join(root, MODULE), 'utf8');
  assert.doesNotMatch(text, /process\.env|import\.meta\.env/);
  assert.deepEqual(sources.filter(({ text }) => /BITCOIN_API_URL/.test(text)).map(({ file }) => file), []);
  const { outputText } = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => name === 'server-only' ? {} : require(name), fixture, fixture.exports);
  const addresses = Object.values(fixture.exports.OUTBOUND);
  for (const address of addresses) assert.equal(new URL(address).protocol, 'https:', address);
  console.log(`outbound: ${addresses.length} addresses on ${new Set(addresses.map(address => new URL(address).host)).size} hosts`);
  assert.equal(addresses.length, 4);
});

test('a path cannot lead an outbound request to another host', async t => {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, MODULE), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => name === 'server-only' ? {} : require(name), fixture, fixture.exports);
  const { outboundFetch } = fixture.exports;
  const requested = [];
  t.mock.method(global, 'fetch', async url => { requested.push(url); return new Response('{}'); });
  await outboundFetch('trongrid', '/wallet/getnowblock', { method: 'POST' });
  await outboundFetch('blockstream', '/tx/' + 'a'.repeat(64));
  assert.deepEqual(requested, ['https://api.trongrid.io/wallet/getnowblock', `https://blockstream.info/api/tx/${'a'.repeat(64)}`]);
  for (const path of ['@attacker.example/x', '.attacker.example/x', ':8443/x']) {
    assert.throws(() => outboundFetch('trongrid', path), /left its service/, path);
  }
  assert.equal(requested.length, 2);
});
