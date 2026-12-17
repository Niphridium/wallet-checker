/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.join(__dirname, "../src");
const hash = "a".repeat(64);
const source = "1BoatSLRHtKNngkdXEeobR76b53LETtpyT";
const recipient = "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy";
const fromHex = "11".repeat(20);
const toHex = "22".repeat(20);
const transferTopic = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const USDT = "a614f803b6fd780986a42c78ec9c7f77e6ded13c";
const now = 1780000000000;

function modules(overrides = {}) {
  const cache = new Map();
  const defaults = {
    "server-only": {},
    "@/lib/ofac/runtime": { currentOfac: async () => ({
      available: true, publishDate: "2026-05-28",
      lookup: address => address === source ? { uid: 16, name: "Fixture match" } : undefined,
    }) },
  };
  const stubs = { ...defaults, ...overrides };
  function load(target) {
    if (cache.has(target)) return cache.get(target);
    const code = readFileSync(`${target}.ts`, "utf8");
    const output = ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const fixture = { exports: {} };
    new Function("require", "module", "exports", output)(name => {
      if (Object.hasOwn(stubs, name)) return stubs[name];
      if (name.startsWith("@/")) return load(path.join(root, name.slice(2)));
      if (name.startsWith(".")) return load(path.resolve(path.dirname(target), name));
      return require(name);
    }, fixture, fixture.exports);
    cache.set(target, fixture.exports);
    return fixture.exports;
  }
  return { resolve: file => load(path.join(root, file)) };
}

function btcTransaction() {
  return {
    txid: hash, fee: 120,
    vin: [{ prevout: { scriptpubkey_address: source, value: 1234500 } },
      { prevout: { scriptpubkey_address: recipient, value: 10 } }, { prevout: null }],
    vout: [{ scriptpubkey_address: source, value: 1234390 }, { value: 0 }],
    status: { confirmed: true, block_height: 900000, block_time: now / 1000 },
  };
}

test("transaction links accept only supported networks and full hashes and scope history to both", () => {
  const { parseTransactionLookup, transactionSearchQuery, transactionHistoryPath } = modules().resolve("lib/transactions/model");
  for (const chain of ["tron", "bitcoin"]) {
    const lookup = parseTransactionLookup(chain, ` 0x${hash.toUpperCase()} `);
    assert.deepEqual(lookup, { chain, hash });
    assert.equal(transactionSearchQuery(lookup.chain, lookup.hash), `chain=${chain}&tx=${hash}`);
    assert.equal(transactionHistoryPath(lookup), `/analysis/history?kind=transaction&chain=${chain}&tx=${hash}`);
  }
  assert.equal(transactionHistoryPath(), "/analysis/history?kind=transaction");
  assert.equal(parseTransactionLookup("eth", hash), undefined);
  assert.equal(parseTransactionLookup(undefined, hash), undefined);
  assert.equal(parseTransactionLookup("tron", [hash, hash]), undefined);
  assert.equal(parseTransactionLookup("bitcoin", `${hash}&kind=wallet`), undefined);
  assert.equal(parseTransactionLookup("bitcoin", hash.slice(1)), undefined);
});

test("BTC query keeps the transaction inputs and outputs separate and screens each address once", async t => {
  const urls = [];
  t.mock.method(global, "fetch", async url => { urls.push(new URL(url).pathname); return Response.json(btcTransaction()); });
  const fixture = modules();
  const route = fixture.resolve("app/api/transaction-analysis/route");
  const reply = await route.GET(new Request(`http://app.test/?chain=bitcoin&tx=0x${hash.toUpperCase()}`));
  assert.equal(reply.status, 200);
  const { transaction, screening } = await reply.json();
  assert.equal(transaction.status, "confirmed");
  assert.equal(transaction.timestamp, now);
  assert.equal(transaction.feeUnits, "120");
  assert.deepEqual(transaction.inputs, [
    { kind: "previous_output", address: source, units: "1234500" },
    { kind: "previous_output", address: recipient, units: "10" }, { kind: "unknown" },
  ]);
  assert.deepEqual(transaction.outputs, [{ address: source, units: "1234390" }, { address: null, units: "0" }]);
  assert.deepEqual(screening.matches, [{ address: source, uid: 16, name: "Fixture match" }]);
  assert.equal(fixture.resolve("lib/transactions/model").formatTransactionAmount("120", "BTC", "en"), "0.0000012\u00a0BTC");
  assert.deepEqual(urls, [`/api/tx/${hash}`]);
});

test("BTC query distinguishes unconfirmed, missing and malformed provider replies", async t => {
  const coinbase = { ...btcTransaction(), vin: [{ is_coinbase: true }], status: { confirmed: false } };
  const responses = [
    Response.json(coinbase), new Response(null, { status: 404 }), new Response(null, { status: 503 }),
    Response.json(null), Response.json({ ...btcTransaction(), txid: "b".repeat(64) }),
  ];
  t.mock.method(global, "fetch", async () => responses.shift());
  const { GET } = modules().resolve("app/api/transaction-analysis/route");
  const query = () => new Request(`http://app.test/?chain=bitcoin&tx=${hash}`);
  assert.equal((await GET(new Request("http://app.test/?chain=tron&tx=bad"))).status, 400);
  const { transaction } = await (await GET(query())).json();
  assert.equal(transaction.status, "pending");
  assert.equal(transaction.timestamp, undefined);
  assert.deepEqual(transaction.inputs, [{ kind: "coinbase" }]);
  for (const status of [404, 503, 503, 503]) assert.equal((await GET(query())).status, status);
});

const trx = { type: "TransferContract", parameter: { value: { owner_address: "41" + fromHex, to_address: "41" + toHex, amount: 7800001 } } };
const trigger = { type: "TriggerSmartContract" };
const txBody = contract => ({ txID: hash, raw_data: { contract: [contract] } });
const txReceipt = additional => ({ id: hash, blockNumber: 1800, blockTimeStamp: now, ...additional });
const usdtLog = data => ({ address: USDT, topics: [transferTopic, fromHex.padStart(64, "0"), toHex.padStart(64, "0")], data: data.padStart(64, "0") });

function tronFixture(body, receipt, latest = {}, ofac = async () => ({ available: false, publishDate: "2026-05-28", lookup: () => undefined })) {
  const client = modules().resolve("lib/tron/client");
  const paths = [];
  const fixture = modules({
    "@/lib/ofac/runtime": { currentOfac: ofac },
    "@/lib/tron/client": { ...client, tronFetch: async (url, init) => {
      paths.push(url);
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), { value: hash });
      if (url.endsWith("infobyid")) return receipt;
      return url.startsWith("/walletsolidity/") ? body : latest;
    } },
  });
  return { ...fixture.resolve("lib/transactions/server"), hexToTron: client.hexToTron, paths };
}

test("TRON query includes native TRX and exact USDT units from the approved contract", async () => {
  const native = tronFixture(txBody(trx), txReceipt({}));
  const trxResult = await native.analyzeTransaction("tron", hash);
  assert.equal(trxResult.transaction.status, "confirmed");
  const from = native.hexToTron(fromHex);
  const to = native.hexToTron(toHex);
  assert.deepEqual(trxResult.transaction.transfers, [{ asset: "TRX", from, to, units: "7800001", contractIndex: 0 }]);
  const large = BigInt("90071992547409930001");
  const log = usdtLog(large.toString(16));
  const approval = { ...log, topics: ["8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925", ...log.topics.slice(1)] };
  const trc = tronFixture(txBody(trigger), txReceipt({ receipt: { result: "SUCCESS" }, fee: 1700000,
    log: [approval, { ...log, address: fromHex }, log, log] }));
  const usdt = await trc.analyzeTransaction("tron", hash);
  assert.equal(usdt.transaction.feeUnits, "1700000");
  assert.deepEqual(usdt.transaction.transfers, [2, 3].map(eventIndex => ({ asset: "USDT", from, to, units: large.toString(), eventIndex })));
  assert.equal(usdt.screening.available, false);
  assert.equal(modules().resolve("lib/transactions/model").formatTransactionAmount(large.toString(), "USDT", "ru"), "90\u00a0071\u00a0992\u00a0547\u00a0409,930001\u00a0USDT");
});

test("TRON query does not turn missing or failed receipts into successful transfers", async () => {
  const log = usdtLog("1");
  const failed = await tronFixture(txBody(trigger), txReceipt({ result: "FAILED", receipt: { result: "REVERT" }, log: [log] })).analyzeTransaction("tron", hash);
  assert.equal(failed.transaction.status, "failed");
  assert.deepEqual(failed.transaction.transfers, []);
  const missing = await tronFixture(txBody(trx), {}).analyzeTransaction("tron", hash);
  assert.equal(missing.transaction.status, "unknown");
  assert.deepEqual(missing.transaction.transfers, []);
  const latest = tronFixture({}, {}, txBody(trx));
  assert.equal((await latest.analyzeTransaction("tron", hash)).transaction.status, "pending");
  assert.equal(latest.paths[2], "/wallet/gettransactionbyid");
  assert.equal(await tronFixture({}, {}).analyzeTransaction("tron", hash), null);
  await assert.rejects(tronFixture({ success: false }, {}).analyzeTransaction("tron", hash));
  await assert.rejects(tronFixture(txBody(trigger), txReceipt({ receipt: { result: "SUCCESS" },
    log: [{ ...log, data: "invalid" }] })).analyzeTransaction("tron", hash));
});

test("signed transaction snapshots reject edits and can only be reopened by the saving owner", async () => {
  const saved = new Map();
  const owners = { Alice: "owner-1", Bob: "owner-2" };
  const db = {
    from: table => {
      assert.equal(table, "wallet_transaction_analyses");
      const criteria = {};
      const query = {
        select: () => query,
        eq: (key, value) => { criteria[key] = value; return query; },
        maybeSingle: async () => ({ data: saved.get(`${criteria.owner_id}:${criteria.id}`) ?? null }),
      };
      return query;
    },
    rpc: async (functionName, args) => {
      assert.equal(functionName, "save_wallet_transaction_analysis");
      const key = `${args.p_owner}:${args.p_id}`;
      if (!saved.has(key)) saved.set(key, { id: args.p_id, observed_at: args.p_observed_at, result: args.p_result });
      return { data: true };
    },
  };
  const fixture = modules({
    "@/lib/storage/server": { storageConfigured: () => true, storageClient: () => db },
    "@/lib/api/owner-route": {
      ownerRoute: (request, _route, action) => owners[request.headers.get("authorization")]
        ? action(owners[request.headers.get("authorization")]) : Response.json({}, { status: 401 }),
      privateJson: (data, status = 200) => Response.json(data, { status }),
    },
  });
  const previous = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_SECRET_KEY = "fixture-secret";
  try {
    const api = fixture.resolve("app/api/transaction-analysis/saved/route");
    const keys = fixture.resolve("lib/transactions/snapshots");
    for (const result of [
      { transaction: { chain: "tron", txId: hash, status: "confirmed", transfers: [] }, screening: { matches: [] } },
      { transaction: { chain: "bitcoin", txId: hash, status: "pending", inputs: [], outputs: [] }, screening: { matches: [] } },
    ]) {
      const key = keys.issueTransactionSaveKey(result);
      const post = body => api.POST(new Request("http://app.test/", { method: "POST", headers: { authorization: "Alice" }, body: JSON.stringify(body) }));
      const get = user => api.GET(new Request(`http://app.test/?id=${key.id}`, { headers: { authorization: user } }));
      assert.equal((await post({ ...key, result: { ...result, screening: { matches: ["tampered"] } } })).status, 400);
      assert.equal((await post({ ...key, observedAt: "2026-01-01T00:00:00.000Z", result })).status, 400);
      assert.equal((await post({ ...key, result })).status, 200);
      assert.equal((await post({ ...key, result })).status, 200);
      assert.equal((await get("Bob")).status, 404);
      const { snapshot } = await (await get("Alice")).json();
      assert.deepEqual(snapshot, { id: key.id, observedAt: key.observedAt, result });
    }
    assert.equal(saved.size, 2);

    // S1-8: the signing key is derived from the database key (RFC 5869 HKDF-SHA256, empty salt, fixed label) and differs from it.
    const derived = keys.saveKeySecret("fixture-secret");
    assert.equal(derived.toString("hex"), "9b8fb37de99ec54fbe9a584e045e033c818317a7982637f8f4d872a546d81a9b");
    assert.notEqual(derived.toString("hex"), Buffer.from("fixture-secret").toString("hex"));
    const result = { transaction: { chain: "tron", txId: hash, status: "confirmed", transfers: [] }, screening: { matches: [] } };
    const fresh = keys.issueTransactionSaveKey(result);
    const withDatabaseKey = createHmac("sha256", "fixture-secret")
      .update(JSON.stringify(["wallet-transaction-analysis/v1", fresh.id, fresh.observedAt, result])).digest("hex");
    assert.equal(keys.verifyTransactionSaveKey({ ...fresh, signature: withDatabaseKey }, result), false);
    assert.equal(keys.verifyTransactionSaveKey(fresh, result), true);
    // Rows are found by their ID and owner, never by the key: a snapshot saved before the change still opens.
    const before = "6f0c6f3e-0d0a-4c39-9a51-5f6c2c1c7a11";
    saved.set(`owner-1:${before}`, { id: before, observed_at: "2026-12-01T00:00:00.000Z", result });
    const reopened = await api.GET(new Request(`http://app.test/?id=${before}`, { headers: { authorization: "Alice" } }));
    assert.deepEqual((await reopened.json()).snapshot, { id: before, observedAt: "2026-12-01T00:00:00.000Z", result });
  } finally {
    if (previous === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = previous;
  }
});

test("analysis history round-trips filtered pages and accepts older transaction links", () => {
  const { readHistoryLocation, historyPath } = modules().resolve("lib/analysis/history");
  const read = query => readHistoryLocation(new URLSearchParams(query));
  for (const chain of ["tron", "bitcoin"]) {
    const { kind, search } = read({ kind: "transaction", chain, tx: "0x" + hash.toUpperCase(), page: "2", size: "50", period: "7", filter: "confirmed" });
    assert.deepEqual(search, { q: hash, chain, page: 2, size: "50", period: "7", filter: "confirmed" });
    assert.deepEqual(read(historyPath(kind, search).split("?")[1]), { kind, search });
  }
  const wallet = read({ kind: "wallet", q: " Тест & case ", filter: "stopped" });
  assert.equal(wallet.search.q, "Тест & case");
  assert.deepEqual(read(historyPath(wallet.kind, wallet.search).split("?")[1]), wallet);
  const bad = read({ kind: "transaction", filter: "stopped", chain: "other", page: "-1", size: "500", period: "999", tx: "wrong" });
  assert.equal(historyPath(bad.kind, bad.search), "/analysis/history?kind=transaction");
});

test("sources of funds retain the exact private snapshot and the address search on return", () => {
  const { sourceLocation, fundSourcePath } = modules().resolve("lib/reports/fund-source-location");
  const report = "12345678-1234-4123-a123-123456789012";
  for (const [chain, address] of [["tron", "TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm"], ["bitcoin", source]]) {
    const selection = { chain, address, report, page: 2 };
    const parse = value => sourceLocation(new URL(value, "https://wallet.example").searchParams);
    assert.deepEqual(parse(fundSourcePath(selection)), selection);
    assert.deepEqual(parse(fundSourcePath({ ...selection, report: undefined })), { ...selection, report: undefined });
  }
  assert.equal(fundSourcePath(sourceLocation(new URLSearchParams("page=1001&report=invalid&chain=etc"))), "/analysis/fund-sources");
});

test("output review retains zero-based evidence for exact denominations at distinct addresses", () => {
  const fixture = modules();
  const { describeBitcoinOutputs } = fixture.resolve("lib/bitcoin/output-pattern");
  const { bitcoinFacts } = fixture.resolve("lib/risk/bitcoin-facts");
  const inputs = ["one", "two", "one"];
  const outputs = [["one", "1"], ["a", "9999"], ["a", "9999"], ["b", "9999"], ["c", "9999"], ["d", "9999"],
    ["a", "10000"], ["b", "10000"], ["c", "10000"], [null, "0"]].map(([address, units]) => ({ address, units }));
  const raw = { txid: hash, status: {confirmed: true}, vin: inputs.map(scriptpubkey_address => ({prevout: {scriptpubkey_address, value: 25000}})),
    vout: outputs.map(({address, units}) => ({scriptpubkey_address: address, value: Number(units)})) };
  const review = describeBitcoinOutputs(inputs, outputs);
  assert.equal(review.inputAddresses, 2);
  assert.equal(review.partial, false);
  assert.deepEqual(review.groups.map(g => [g.units, g.distinctAddresses, g.examples.map(e => e.index)]),
    [["9999", 4, [1,3,4]], ["10000", 3, [6,7,8]]]);
  const facts = bitcoinFacts("one", [raw]);
  assert.deepEqual(facts.evidence[0].bitcoinOutputPattern, review);
  assert.deepEqual(facts.counterparties, []);
  assert.equal(facts.evidence[0].transfers, undefined);
  assert.deepEqual(describeBitcoinOutputs(["one","one"], outputs).groups, []);
  assert.deepEqual(describeBitcoinOutputs(inputs, outputs.slice(1,4)).groups, []);
  assert.equal(describeBitcoinOutputs(["one",null], outputs).partial, true);
  assert.equal(describeBitcoinOutputs(inputs, [{address:null, units:"42"}]).partial, true);
});

test("BIP 78 Payjoin proposal has two unequal outputs and does not meet the equal-output criterion", () => {
  // Satoshi values decoded from the successful payjoin proposal in https://bips.dev/78/#test-vectors.
  const { describeBitcoinOutputs } = modules().resolve("lib/bitcoin/output-pattern");
  const sample = describeBitcoinOutputs(["sender","receiver"], [
    {address:"change", units:"95982886"}, {address:"payment", units:"4000000"},
  ]);
  assert.equal(sample.partial, false);
  assert.deepEqual(sample.groups, []);
});

test("assistant links always select one exact case version and support the archived picker", () => {
  const { parseAssistantLocation, assistantPath } = modules().resolve("lib/cases/assistant-location");
  const id = "81000000-0000-4000-8000-000000000001";
  assert.equal(assistantPath(undefined, true), "/assistant?archived=1");
  const pinned = parseAssistantLocation(id, "12");
  assert.deepEqual(pinned, { id, version: 12 });
  assert.equal(assistantPath(pinned), "/assistant?case=" + id + "&version=12");
  for (const value of [null, "0", "2.5", "1e2", "2147483648"]) assert.equal(parseAssistantLocation(id, value), undefined);
  assert.equal(parseAssistantLocation("invalid", "1"), undefined);
});

test("assistant history scopes requests to the authenticated owner and validates the version, question and cursor", async () => {
  const calls = [];
  const id = "81000000-0000-4000-8000-000000000001";
  const records = modules({
    "@/lib/storage/server": {storageClient: () => ({rpc: async (name, params) => {
      calls.push(params);
      return { data: name.startsWith("list_") ? Array.from({length: 21}, (_, i) => ({seq: String(25-i)})) : "saved" };
    }})},
    "@/lib/api/owner-route": {ownerRoute: (_req, _route, work) => work("signed-in-owner"), readJsonBody: req => req.json(),
      privateJson: (body, status) => Response.json(body, {status})},
  }).resolve("app/api/cases/[id]/assistant/route");
  const context = {params: Promise.resolve({id})};
  const post = (version, obj) => records.POST(new Request("http://app.test/?version="+version, {method:"POST", body:JSON.stringify(obj)}),context);
  const body = {requestId:id, owner:"other", question:{kind:"transfer",lookup:"hash",direction:"outgoing"}};
  assert.equal((await post("1",body)).status,200);
  assert.deepEqual(calls[0],{p_owner:"signed-in-owner",p_case:id,p_version:1,p_request:id,p_question:body.question});
  assert.equal((await post("1",{...body,question:{...body.question,direction:"other"}})).status,400);
  assert.equal((await post("bad",body)).status,400);
  assert.equal((await records.GET(new Request("http://app.test/?version=2&before=9223372036854775808"),context)).status,400);
  assert.equal(calls.length,1);
  const result=await (await records.GET(new Request("http://app.test/?version=2&before=9007199254740993"),context)).json();
  assert.equal(result.rows.length,20);
  assert.equal(result.next,"6");
  assert.deepEqual(calls[1],{p_case:id,p_owner:"signed-in-owner",p_version:2,p_before:"9007199254740993"});
});

test("named conversations retain versioned links and reject invalid thread IDs", () => {
  const { assistantPath, parseAssistantLocation } = modules().resolve("lib/cases/assistant-location");
  const id = "81000000-0000-4000-8000-000000000001";
  const thread = "81000000-0000-4000-8000-000000000002";
  assert.equal(assistantPath(parseAssistantLocation(id, "1", thread), true), "/assistant?case="+id+"&version=1&thread="+thread+"&archived=1");
  assert.equal(parseAssistantLocation(id, "1", ""), undefined);
  assert.equal(parseAssistantLocation(id, "1", "bad"), undefined);
});

test("thread edits use authenticated owner, validate titles and handle concurrent revisions", async () => {
  const calls = [];
  const id = "81000000-0000-4000-8000-000000000001";
  const api = modules({
    "@/lib/storage/server": { storageClient: () => ({ rpc: async (name, params) => {
      calls.push({name, params});
      return {data: "conflict"};
    } }) },
    "@/lib/api/owner-route": {ownerRoute: (_req, _route, work) => work("owner"), readJsonBody: req => req.json(),
      privateJson: (body, status) => Response.json(body, {status})},
  }).resolve("app/api/cases/[id]/assistant/threads/route");
  const post = body => api.POST(new Request("http://fixture/?version=4", {method:"POST",body:JSON.stringify(body)}), {params:Promise.resolve({id})});
  assert.equal((await post({id,title:"   ",action:"create"})).status,400);
  assert.equal((await post({id,archived:true,revision:0,action:"archive"})).status,400);
  assert.equal((await post({id,title:" Rename ",revision:2,action:"rename",owner:"foreign"})).status,409);
  assert.deepEqual(calls,[{name:"edit_wallet_assistant_thread",params:{p_owner:"owner",p_case:id,p_version:4,p_thread:id,p_title:"Rename",p_revision:2,p_archived:null}}]);
});

test("case evidence links keep a named conversation and leave existing version links intact", () => {
  const { caseVersionPath, parseThreadId } = modules().resolve("lib/cases/assistant-location");
  const id = "81000000-0000-4000-8000-000000000001";
  const thread = "82000000-0000-4000-8000-000000000002";
  assert.equal(caseVersionPath(id, 3, parseThreadId(thread)), "/cases/"+id+"?version=3&thread="+thread);
  for (const invalid of [undefined, "", "https://example.org", [thread]]) {
    assert.equal(caseVersionPath(id, 3, parseThreadId(invalid)), "/cases/"+id+"?version=3");
  }
});

test("graph thumbnail preserves placement, hides removed nodes and omits address and note text", () => {
  const { graphLibraryPreview } = modules().resolve("lib/cases/graph-library");
  const graph = { nodes: [
    {id:"private1",type:"address",risk:"none",x:50,y:30}, {id:"private2",type:"wallet",risk:"high",x:250,y:30},
    {id:"hidden",type:"wallet",risk:"none",x:-10,y:30},
  ], edges:[{source:"private1",target:"private2"}, {source:"private1",target:"hidden"}] };
  const preview = graphLibraryPreview(graph, { nodeViews:{hidden:{hidden:true}}, annotations:[{x:50,y:60,text:"private note"}] });
  assert.deepEqual(preview.lines, [[0,1]]);
  assert.ok(preview.points[0].x < preview.points[1].x);
  assert.equal(preview.points[0].y, preview.points[1].y);
  assert.ok(preview.notes[0].y > preview.points[0].y);
  assert.ok(!JSON.stringify(preview).includes("private"));
  assert.equal(preview.points[1].flagged,true);
  const dense = graphLibraryPreview({nodes:Array.from({length:100}, (_,x)=>({id:String(x),x,y:0})),edges:[]},{});
  assert.equal(dense.partial,true);
  assert.equal(dense.points.length,80);
});

test("graph library URLs restore the submitted mode, query and page without losing the matched version or anchor", () => {
  const { readGraphSearch, graphListPath, withGraphReturn } = modules().resolve("lib/cases/graph-library");
  const search = { q: "TRON & BTC #1", mode: "label", page: 1 };
  const list = new URL(graphListPath(search, "checkId=fixture"), "http://localhost");
  assert.equal(list.searchParams.get("page"), "2");
  assert.equal(list.searchParams.get("checkId"), "fixture");
  assert.deepEqual(readGraphSearch(Object.fromEntries(list.searchParams)), search);
  const result = new URL(withGraphReturn("/cases/example?version=2&node=a%3ATest#case-graph",search),list);
  assert.equal(result.hash, "#case-graph");
  assert.deepEqual([result.searchParams.get("node"),result.searchParams.get("version"),result.searchParams.get("from")],["a:Test","2","graphs"]);
  assert.deepEqual(readGraphSearch(Object.fromEntries(result.searchParams)),search);
  assert.equal(graphListPath(readGraphSearch({ page:"1002",mode:"wrong",q:["a","b"] })),"/graphs");
  assert.equal(withGraphReturn("/cases/example#case-graph"),"/cases/example#case-graph");
});

test("case section links retain the destination for login, history and saved evidence", () => {
  const { caseSections, caseSectionFromHash, caseFocusHash } = modules().resolve("lib/cases/evidence");
  for (const key of Object.keys(caseSections)) {
    const fragment = "#case-tab-" + key;
    assert.equal(caseSectionFromHash(caseFocusHash(fragment)), key);
  }
  const id = "eabb7726-a8c4-49a8-b280-9974c97b2ebd";
  for (const fragment of ["#case-evidence-E3", "#deep-check", "#deep-check-" + id, "#saved-path-" + id, "#case-paths"]) {
    assert.equal(caseSectionFromHash(caseFocusHash(fragment)), "evidence");
  }
  assert.equal(caseSectionFromHash(caseFocusHash("#case-version-changes")), "versions");
  assert.equal(caseSectionFromHash(caseFocusHash("#case-conclusion")), "notes");
  assert.equal(caseSectionFromHash(caseFocusHash("#case-assistant")), "assistant");
  assert.equal(caseSectionFromHash("", true), "evidence");
  assert.equal(caseSectionFromHash("#case-graph", true), "graph");
  for (const invalid of ["#case-tab-constructor", "#case-tab-__proto__", "#case-tab-notes/extra", "#case-evidence-E0"]) {
    assert.equal(caseFocusHash(invalid), "");
  }
});
