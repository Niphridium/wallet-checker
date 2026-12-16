/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');

function load(path, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '../src', path), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const target = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => imports[name] ?? require(name), target, target.exports);
  return target.exports;
}

const entryId = '81100000-0000-4000-8000-000000000010';
const reviewId = '81100000-0000-4000-8000-000000000011';
const tron = 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm';
const btc = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
const stamp = '2026-12-01T02:00:00.000000+00:00';
const response = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
function loadRoutes(db) {
  return load('app/api/entities/reviews/route.ts', {
    '@/lib/api/owner-route': {
      readJsonBody: request => request.json(), privateJson: response,
      ownerRoute: (request, _route, action) => request.headers.has('Authorization') ? action(request.headers.get('Authorization')) : response({ error: 'sign_in' }, 401),
    },
    '@/lib/chains/address': { validateAddress: async address => address === tron || address === btc
      ? { ok: true, chain: address === tron ? 'tron' : 'bitcoin', address } : { ok: false } },
    '@/lib/entities/model': load('lib/entities/model.ts'),
    '@/lib/entities/reviews': load('lib/entities/reviews.ts'),
    '@/lib/storage/server': { storageClient: () => db },
  });
}

test('a confirmation requires an HTTP(S) evidence URL, rationale and confidence; the owner is taken from the session', async () => {
  const writes = [];
  const routes = loadRoutes({ async rpc(name, args) { writes.push([name, args]); return { data: args.p_owner === 'owner' ? 'saved' : 'not_found' }; } });
  const valid = { entryId, id: reviewId, expected: 3, labelUpdatedAt: stamp, decision: 'confirmed', confidence: 'high',
    rationale: '  Matching signed publication.  ', evidenceUrl: 'HTTPS://EXAMPLE.TEST/proof?origin=primary' };
  const save = (body, owner = 'owner') => routes.POST(new Request('https://wallet.example/api/entities/reviews', {
    method: 'POST', body: JSON.stringify(body), headers: owner ? { Authorization: owner } : {},
  }));
  for (const evidenceUrl of ['', 'javascript:alert(1)', 'https://user:password@example.test/', 'file:///tmp/proof']) {
    const result = await save({ ...valid, evidenceUrl });
    assert.equal(result.status, 400);
    assert.equal((await result.json()).error, 'invalid_evidence');
  }
  assert.equal((await save({ ...valid, rationale: '   ' })).status, 400);
  assert.equal((await save({ ...valid, confidence: null })).status, 400);
  assert.equal((await save(valid, '')).status, 401);
  assert.deepEqual(writes, []);
  assert.equal((await save({ ...valid, owner: 'owner' }, 'foreign')).status, 404);
  const result = await save({ ...valid, owner: 'foreign' });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).id, reviewId);
  assert.deepEqual(writes.at(-1), ['record_wallet_entity_review', {
    p_owner: 'owner', p_entry: entryId, p_id: reviewId, p_expected: 3, p_label_updated_at: stamp, p_decision: 'confirmed',
    p_confidence: 'high', p_rationale: 'Matching signed publication.', p_evidence_url: 'https://example.test/proof?origin=primary',
  }]);
  assert.equal((await save({ ...valid, decision: 'outdated', confidence: null, evidenceUrl: '' })).status, 200);
  assert.equal(writes.at(-1)[1].p_evidence_url, null);
});

test('TRON and BTC review history is resolved through the owner’s entry and is paginated by revision', async () => {
  const reads = [];
  const routes = loadRoutes({ from(table) {
    const filters = new Map();
    reads.push([table, filters]);
    return {
      select() { return this; }, eq(key, value) { filters.set(key, value); return this; },
      lt(key, value) { filters.set(key, value); return this; }, order() { return this; },
      async maybeSingle() { return { data: filters.get('owner_id') === 'owner' ? { id: entryId, active: false } : null }; },
      async limit(count) { return { data: Array.from({ length: count }, (_, i) => ({ revision: filters.get('revision') - i - 1 })) }; },
    };
  } });
  const get = (address, owner = 'owner') => routes.GET(new Request(`https://wallet.example/api/entities/reviews?address=${address}&before=13`,
    { headers: { Authorization: owner } }));
  for (const [chain, address] of [['tron', tron], ['bitcoin', btc]]) {
    const report = await get(address);
    assert.equal(report.headers.get('Cache-Control'), 'private, no-store');
    const { entry, reviews, more } = await report.json();
    assert.equal(entry.active, false);
    assert.deepEqual(reviews.map(item => item.revision), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    assert.equal(more, true);
    assert.deepEqual(Object.fromEntries(reads.at(-2)[1]), { owner_id: 'owner', chain, address });
    assert.deepEqual(Object.fromEntries(reads.at(-1)[1]), { entry_id: entryId, revision: 13 });
    assert.deepEqual(await (await get(address, 'foreign')).json(), { entry: null, reviews: [], more: false });
    assert.equal(reads.at(-1)[0], 'wallet_personal_addresses');
  }
});
