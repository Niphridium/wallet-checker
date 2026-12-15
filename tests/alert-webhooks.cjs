/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');

function load(file, imports = {}, env = {}) {
  const source = readFileSync(join(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', 'process', outputText)(specifier =>
    Object.hasOwn(imports, specifier) ? imports[specifier] : require(specifier), fixture, fixture.exports, { env });
  return fixture.exports;
}

const owner = '12345678-1234-4234-8234-123456789012';
const generation = '44444444-4444-4444-8444-444444444444';
const env = {
  WALLET_ALERT_WEBHOOK_KEY: '12'.repeat(32),
  WALLET_ALERT_WEBHOOK_TARGETS: JSON.stringify({ [owner]: 'https://receiver.example/alerts' }),
};
const routeFile = 'src/app/api/integrations/alert-webhook/route.ts';
const libFile = 'src/lib/integrations/alert-webhooks.ts';
const core = load(libFile, { 'server-only': {} }, env);
const event = {
  owner_id: owner, generation, event_id: 'event', event_at: '2026-11-30T03:25:00+00:00',
  endpoint: 'https://receiver.example/alerts', attempts: 1, lease_id: 'lease',
};

test('signed alert uses the original immutable event ID for TRON and BTC retries', () => {
  const secret = core.alertSigningSecret(core.webhookMaster(), owner, generation);
  assert.notEqual(secret, core.alertSigningSecret(core.webhookMaster(), owner, 'other-generation'));
  assert.notEqual(secret, core.alertSigningSecret(core.webhookMaster(), 'other-owner', generation));
  for (const chain of ['tron', 'bitcoin']) {
    const first = core.signedAlert({ ...event, chain }, secret, 1000);
    const retry = core.signedAlert({ ...event, chain, attempts: 2, lease_id: 'renewed' }, secret, 2000);
    assert.equal(first.body, retry.body);
    assert.deepEqual(JSON.parse(first.body), {
      version: 1, type: 'monitor.alert.created', id: event.event_id, chain, occurredAt: '2026-11-30T03:25:00.000Z',
    });
    const digest = createHmac('sha256', Buffer.from(secret, 'hex')).update('1000.' + first.body).digest('hex');
    assert.equal(first.headers['X-Wallet-Signature'], 'v1=' + digest);
    assert.equal(first.headers['X-Wallet-Event-Id'], retry.headers['X-Wallet-Event-Id']);
    assert.notEqual(first.headers['X-Wallet-Signature'], retry.headers['X-Wallet-Signature']);
  }
  for (const status of [null, 408, 425, 429, 503]) {
    assert.equal(core.alertDeliveryStatus(2, status), 'pending');
    assert.equal(core.alertDeliveryStatus(3, status), 'failed');
  }
  assert.equal(core.alertDeliveryStatus(1, 302), 'failed');
  assert.equal(core.alertDeliveryStatus(1, 403), 'failed');
  assert.equal(core.alertDeliveryStatus(3, 204), 'delivered');
});

test('receiver must match the server assignment and transport pins a checked DNS address', async () => {
  assert.equal(core.allowedWebhook(owner).href, event.endpoint);
  assert.equal(core.allowedWebhook('other-owner'), null);
  for (const endpoint of [
    'http://receiver.example/path', 'https://127.0.0.1/path', 'https://[::1]/path', 'https://receiver.example:8443/path',
    'https://user:pwd@receiver.example/path', 'https://receiver.example/path?extra=1', 'https://receiver.example/path#fragment',
  ]) {
    const config = { ...env, WALLET_ALERT_WEBHOOK_TARGETS: JSON.stringify({ [owner]: endpoint }) };
    assert.equal(load(libFile, { 'server-only': {} }, config).allowedWebhook(owner), null, endpoint);
  }

  let addresses = ['8.8.8.8', '127.0.0.1'];
  const posts = [];
  const transport = load(libFile, {
    'server-only': {},
    'node:dns/promises': { Resolver: class {
      async resolve4(hostname) { assert.equal(hostname, 'receiver.example'); return addresses; }
    } },
    'node:https': { request(options, callback) {
      posts.push(options);
      return {
        once() {},
        end() { callback({ statusCode: 302, destroy() {} }); },
      };
    } },
  }, env);
  const target = core.allowedWebhook(owner);
  const message = core.signedAlert({ ...event, chain: 'tron' }, core.alertSigningSecret(core.webhookMaster(), owner, generation), 1000);
  await assert.rejects(transport.postAlert(target, message), /public IPv4/);
  assert.equal(posts.length, 0);
  addresses = ['8.8.8.8'];
  assert.equal(await transport.postAlert(target, message), 302);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].hostname, '8.8.8.8');
  assert.equal(posts[0].servername, target.hostname);
  assert.equal(posts[0].headers.Host, target.host);
  assert.equal(posts[0].rejectUnauthorized, true);
});

test('subscription activation requires explicit confirmation and server settings for the signed-in owner', async () => {
  const calls = [];
  const api = load(routeFile, {
    '@/lib/cases/server': {
      caseRequest: (request, action) => request.headers.has('authorization')
        ? action(owner) : Response.json({ error: 'sign_in' }, { status: 401 }),
      caseBody: request => request.json(),
      caseResponse: (body, status) => Response.json(body, { status }),
    },
    '@/lib/integrations/alert-webhooks': core,
    '@/lib/storage/server': { storageClient: () => ({
      rpc: async (name, args) => {
        calls.push([name, args]);
        return { data: name === 'enable_wallet_alert_webhook' ? generation : false };
      },
    }) },
  });
  const invoke = (handler, body, signedIn = true) => handler(new Request('https://wallet.example', {
    method: 'POST', body: JSON.stringify(body), headers: signedIn ? { authorization: 'token' } : {},
  }));
  assert.equal((await invoke(api.POST, { confirm: true }, false)).status, 401);
  assert.equal((await invoke(api.POST, { confirm: false })).status, 400);
  assert.equal((await invoke(api.POST, { confirm: true, endpoint: 'https://other.example/' })).status, 400);
  assert.equal(calls.length, 0);
  const created = await invoke(api.POST, { confirm: true });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).secret, core.alertSigningSecret(core.webhookMaster(), owner, generation));
  assert.deepEqual(calls[0], ['enable_wallet_alert_webhook', { p_owner: owner, p_endpoint: event.endpoint }]);
  assert.equal((await invoke(api.PATCH, { generation })).status, 404);
  assert.deepEqual(calls[1], ['disable_wallet_alert_webhook', { p_owner: owner, p_generation: generation }]);
});

test('delivery history exposes the owner’s original alert payload and distinguishes retry, active and expired attempts', async () => {
  const other = '99999999-9999-4999-8999-999999999999';
  const next = '2026-12-02T10:20:00Z';
  const rows = [
    ['pending', 0, null, null], ['pending', 1, 503, null],
    ['pending', 2, 503, '2100-01-01T00:00:00Z'], ['pending', 3, null, '2000-01-01T00:00:00Z'],
    ['delivered', 2, 202, null], ['failed', 1, 403, null], ['cancelled', 0, null, null],
  ].map(([status, attempts, http_status, lease_until], index) => ({
    owner_id: owner, event_id: String(index), event_at: event.event_at, chain: index % 2 ? 'bitcoin' : 'tron',
    status, attempts, http_status, next_at: next, lease_until,
  }));
  rows.push({...rows[0], event_id: 'private', owner_id: other});
  const db = { from(name) {
    const filters = [];
    let fields;
    const query = {
      select(value) { fields = value.split(','); return this; },
      eq(key, value) { filters.push([key, value]); return this; },
      order() { return this; },
      maybeSingle() { assert.equal(name, 'wallet_alert_webhooks'); return {data:null}; },
      limit(size) {
        assert.equal(name, 'wallet_alert_deliveries');
        return {data:rows.filter(row => filters.every(([k,v]) => row[k] === v)).slice(0, size)
          .map(row => Object.fromEntries(fields.map(key => [key,row[key]])))};
      },
    };
    return query;
  }};
  const api = load(routeFile, {
    '@/lib/cases/server': {caseRequest: (req, action) => action(req.headers.get('authorization')), caseResponse: Response.json},
    '@/lib/integrations/alert-webhooks': core, '@/lib/storage/server': {storageClient: () => db},
  });
  const history = async account => (await (await api.GET(new Request('https://wallet.example', {headers:{authorization:account}}))).json()).deliveries;
  const entries = await history(owner);
  assert.deepEqual(entries.map(d => d.phase), ['pending','retry','sending','unconfirmed','delivered','failed','cancelled']);
  assert.deepEqual(entries.map(d => d.retry_after), [null,next,null,null,null,null,null]);
  for (const row of entries) {
    assert.deepEqual(row.event, JSON.parse(core.signedAlert(row, 'ab'.repeat(32), 1234).body));
    for (const key of ['owner_id', 'generation', 'lease_until', 'lease_id', 'secret', 'endpoint']) assert.ok(!(key in row));
  }
  assert.deepEqual((await history(other)).map(row => row.event_id), ['private']);
});

test('worker retries TRON and BTC after a temporary response; receiver verifies signatures and deduplicates events', async t => {
  const {createServer} = require('node:http');
  const {once} = require('node:events');
  const secret = core.alertSigningSecret(core.webhookMaster(), owner, generation);
  const accepted = new Map();
  const received = [];
  const receiver = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const expected = 'v1=' + createHmac('sha256', Buffer.from(secret, 'hex'))
      .update(request.headers['x-wallet-timestamp'] + '.' + body).digest('hex');
    if (expected !== request.headers['x-wallet-signature']) { response.writeHead(401).end(); return; }
    const payload = JSON.parse(body);
    if (payload.id !== request.headers['x-wallet-event-id']) { response.writeHead(400).end(); return; }
    received.push(body);
    const duplicate = accepted.has(payload.id);
    if (!duplicate) accepted.set(payload.id, payload);
    response.writeHead(duplicate ? 202 : 503).end();
  });
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  t.after(() => new Promise(resolve => {receiver.close(resolve); receiver.closeAllConnections();}));
  const jobs = ['tron','bitcoin'].map(chain => ({...event, event_id:'fixture-' + chain, chain, status:'pending', attempts:0}));
  const db = {
    rpc: async name => {
      assert.equal(name, 'claim_wallet_alert_deliveries');
      return {data:jobs.filter(job => job.status === 'pending').map(job => {
        job.attempts++; job.lease_id = 'claim-' + job.attempts;
        return {...job};
      })};
    },
    from(name) {
      assert.equal(name, 'wallet_alert_deliveries');
      const filters = [];
      let patch;
      return { select() {return this;}, eq(k,v) {filters.push([k,v]);return this;},
        update(value) {patch=value;return this;},
        maybeSingle() {
          const row = jobs.find(job => filters.every(([key,value]) => job[key] === value));
          if (row && patch) Object.assign(row, patch);
          return {data:row ? {event_id:row.event_id} : null};
        },
      };
    },
  };
  const worker = load('src/app/api/cron/alert-webhooks/route.ts', {
    '@/lib/storage/server': {storageClient: () => db,storageConfigured: () => true},
    '@/lib/integrations/alert-webhooks': {...core, postAlert: async (target, {body,headers}) => {
      assert.equal(target.href, event.endpoint);
      return (await fetch('http://127.0.0.1:' + receiver.address().port, {method:'POST',headers,body})).status;
    }},
  }, {...env, CRON_SECRET:'fixture-cron'});
  const run = async () => (await (await worker.GET(new Request('https://wallet.example', {headers:{authorization:'Bearer fixture-cron'}}))).json());
  assert.equal((await run()).pending, 2);
  assert.ok(jobs.every(job => job.http_status === 503 && job.attempts === 1));
  assert.equal((await run()).delivered, 2);
  assert.ok(jobs.every(job => job.http_status === 202 && job.attempts === 2));
  assert.equal((await run()).delivered, 0);
  assert.equal(received.length, 4);
  assert.deepEqual([...accepted.keys()].sort(), ['fixture-bitcoin','fixture-tron']);
  for (const payload of accepted.values()) assert.equal(received.filter(body => body === JSON.stringify(payload)).length, 2);
});
