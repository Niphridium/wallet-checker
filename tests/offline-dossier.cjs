/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash, webcrypto } = require('node:crypto');

function verifier() {
  const html = fs.readFileSync(path.join(__dirname, '../assets/verify-case.html'), 'utf8');
  const elements = new Map();
  const context = vm.createContext({
    matchTronReceipt: require("../src/lib/tron/receipt-proof.cjs").matchTronReceipt,
    fflate: require("fflate"), Blob, Uint8Array, crypto: webcrypto, URLSearchParams, location: { search: '?lang=en' }, navigator: { language: 'en' },
    document: { documentElement: {}, getElementById(id) {
      if (!elements.has(id)) elements.set(id, { textContent: '' });
      return elements.get(id);
    } },
  });
  const {verify,unpack} = vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1]+'\n({verify,unpack})',context);
  const check = async (files, hash, log) => {
    const entries=new Map();
    for(const f of files){
      if(entries.has(f.name))throw Error("duplicate");
      entries.set(f.name,new Uint8Array(await f.arrayBuffer()));
    }
    const bytes=require("fflate").zipSync(Object.fromEntries(entries));
    return verify(unpack(bytes),hash,log);
  };
  // The ZIP bytes as given, for crafted archives.
  check.bytes = async (bytes, hash, log) => verify(unpack(new Uint8Array(bytes)), hash, log);
  return check;
}

const sha = data => createHash('sha256').update(data).digest('hex');
function file(name, body) {
  const f = new File([body],name);
  Object.defineProperty(f,'webkitRelativePath',{value:'case/'+name});
  return f;
}
function fixture({calc='case-history-units-v1', wrongSum=false, dangling=false, noHistory=false}={}) {
  const identity={caseId:'fixture',version:2,lang:'en'};
  const row={txId:'d'.repeat(64),direction:'incoming',amountUnits:'9007199254740993'};
  const run={id:'run',address:'A',chain:'tron',rows:noHistory?null:[row]};
  const files={
    'dossier.json':JSON.stringify({...identity,graph:{nodes:[{id:'A'}],edges:dangling?[{source:'A',target:'missing'}]:[]},
      paths:[], checks:[{...run,type:'deep_check'}]}),
    'dossier.pdf':'pdf','dossier.csv':'csv',
    'metrics.json':JSON.stringify({...identity,nodes:1,edges:0,paths:0,checks:[{id:'run',
      totals:noHistory?null:{count:1,incoming:wrongSum?'9007199254740992':row.amountUnits,outgoing:'0',self:'0'}}]}),
    'history.json':JSON.stringify({...identity,checks:[run]}),
  };
  const manifest=JSON.stringify({...identity,schema:1,scope:'saved-case',calculator:calc,
    files:Object.entries(files).map(([name,data])=>({name,size:Buffer.byteLength(data),sha256:sha(data)}))});
  return { files:[...Object.entries(files).map(([name,data])=>file(name,data)), file('manifest.json',manifest)], hash:sha(manifest) };
}

test('offline dossier verifies exact units, separates absent evidence and identifies unsupported methodology',async()=>{
  const verify=verifier();
  for(const options of [{},{noHistory:true},{calc:'future'}]) {
    const {files,hash}=fixture(options);
    const lines=[];
    await verify(files,hash,s=>lines.push(s));
    assert.match(lines[0],/Integrity matches/);
    if(options.calc) assert.deepEqual(lines.slice(1),['Unsupported format or methodology. Recalculation unavailable.']);
    else assert.match(lines.at(-1),options.noHistory?/without saved rows.*1$/:/recalculated totals.*1$/);
  }
});
test('offline verifier detects modified bytes, inconsistent sums, broken references, missing and extra files',async()=>{
  const verify=verifier();
  const {files,hash}=fixture();
  for(const input of [files.slice(1), [...files,file('extra','extra')], [...files,files[0]],
    files.map(f=>f.name==='dossier.pdf'?file('dossier.pdf','PDF'):f)]) {
    await assert.rejects(()=>verify(input,hash,()=>{}));
  }
  await assert.rejects(()=>verify(files,'f'.repeat(64),()=>{}),/checksum/);
  for(const options of [{wrongSum:true},{dangling:true}]) {
    const updated=fixture(options);
    await assert.rejects(()=>verify(updated.files,updated.hash,()=>{}));
  }
});

test('offline schema 2 replays the original TRON log even when modified amounts have a consistent new manifest',async()=>{
  const verify=verifier(), bytes=fixture().files;
  const originals={};
  for(const entry of bytes) originals[entry.name]=await entry.text();
  const manifest=JSON.parse(originals['manifest.json']);
  delete originals['manifest.json'];
  manifest.schema=2;
  const address='TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm', peer='TA9pkx4DFxrEw8JZzUtyDrh2uAat1LDuJL';
  const history=JSON.parse(originals['history.json']), dossier=JSON.parse(originals['dossier.json']);
  history.checks[0].address=address;
  dossier.checks[0].address=address;
  const [row]=history.checks[0].rows;
  Object.assign(row,{from:peer,to:address,timestamp:12345});
  const verified={runId:'run',txId:row.txId,block:40,savedAt:'2026-12-01T00:00:00Z',indexes:[1]};
  const sourceCaseId = '12f56601-23e1-4d58-a547-0c8aed625d87';
  dossier.importedFrom = { caseId: sourceCaseId, version: 5 };
  dossier.receiptReviews = [{ runId: 'run', version: 4, sourceCaseId, checkedAt: verified.savedAt,
    results: [{ txId: row.txId, status: 'matched' }] }];
  dossier.tronReceipts=[verified];
  originals['history.json']=JSON.stringify(history);
  originals['dossier.json']=JSON.stringify(dossier);
  const {default:bs58}=require('bs58');
  const topic=s=>Buffer.from(bs58.decode(s)).subarray(1,21).toString('hex').padStart(64,'0');
  // Since 17.12 a copied review carries only the mark, with the version of the case it came from (9 here, above this
  // package's version); a mark that also names a case is refused.
  const current={...dossier};
  delete current.importedFrom;
  const marked=patch=>JSON.stringify({...current,receiptReviews:[{...dossier.receiptReviews[0],sourceCaseId:undefined,version:9,...patch}]});
  for(const [amount,text,refused] of [[row.amountUnits,originals['dossier.json']],['9',originals['dossier.json'],/does not match its TronGrid receipt/],
    [row.amountUnits,marked({copied:true})],[row.amountUnits,marked({copied:true,sourceCaseId}),/./]]){
    const raw=JSON.stringify({id:row.txId,receipt:{result:'SUCCESS'},blockNumber:40,blockTimeStamp:12345,log:[{},{
      address:'a614f803b6fd780986a42c78ec9c7f77e6ded13c',topics:['ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',topic(peer),topic(address)],
      data:BigInt(amount).toString(16).padStart(64,'0')}]});
    const name='receipt-'+sha(raw)+'.json';
    const files={...originals,'dossier.json':text,[name]:raw,'receipts.json':JSON.stringify({caseId:dossier.caseId,version:dossier.version,lang:'en',
      source:'https://api.trongrid.io/walletsolidity/gettransactioninfobyid',decoder:'tron-usdt-log-v1',entries:[{...verified,file:name}]})};
    manifest.files=Object.entries(files).map(([name,data])=>({name,size:Buffer.byteLength(data),sha256:sha(data)}));
    files['manifest.json']=JSON.stringify(manifest);
    const lines=[];
    const run=()=>verify(Object.entries(files).map(([n,b])=>file(n,b)),sha(files['manifest.json']),s=>lines.push(s));
    if(!refused){await run();assert.ok(lines.some(s=>s.includes('saved receipts · 1 / 1')));}
    else await assert.rejects(run,refused);
  }
});

test('offline schema 3 verifies disputed events against the original receipt and identifies legacy decisions', async () => {
  const verify=verifier(), base=fixture();
  const original={};
  for(const f of base.files) original[f.name]=await f.text();
  const manifest=JSON.parse(original['manifest.json']), dossier=JSON.parse(original['dossier.json']);
  delete original['manifest.json'];
  const txId='a'.repeat(64), from='TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm', to='TA9pkx4DFxrEw8JZzUtyDrh2uAat1LDuJL';
  const {default:bs58}=require('bs58');
  const topic=s=>Buffer.from(bs58.decode(s)).subarray(1,21).toString('hex').padStart(64,'0');
  const log={address:'a614f803b6fd780986a42c78ec9c7f77e6ded13c',topics:[
    'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',topic(from),topic(to)],data:'4'.padStart(64,'0')};
  const source=JSON.stringify({id:txId,receipt:{result:'SUCCESS'},blockNumber:4,blockTimeStamp:12345,log:[{},log]});
  const decision={mode:'verify',txId,eventIndex:1,match:{block:4,blockTime:12345,receiptHash:sha(source),
    observation:{from,to,amountUnits:'4'}}};
  async function check(row, sources, schema=3) {
    const files={...original,'dossier.json':JSON.stringify({...dossier,transferDecisions:[row]})};
    if(sources) files['event-receipts.json']=JSON.stringify({caseId:dossier.caseId,version:dossier.version,lang:'en',decoder:'tron-usdt-log-v1',sources});
    const m=JSON.stringify({...manifest,schema,files:Object.entries(files).map(([name,data])=>({name,size:Buffer.byteLength(data),sha256:sha(data)}))});
    files['manifest.json']=m;
    const lines=[];
    await verify(Object.entries(files).map(([name,body])=>file(name,body)),sha(m),line=>lines.push(line));
    return lines.join('\n');
  }
  assert.match(await check(decision,{[txId]:source}),/enclosed receipts · 1 \/ 1/);
  assert.match(await check({...decision,match:{...decision.match,receiptHash:undefined}},undefined,1),/enclosed receipts · 0 \/ 1/);
  for(const altered of [{...decision,eventIndex:0},{...decision,match:{...decision.match,blockTime:23456}},
    {...decision,match:{...decision.match,observation:{from,to,amountUnits:'6'}}}]) {
    await assert.rejects(()=>check(altered,{[txId]:source}));
  }
  await assert.rejects(()=>check(decision,{}));
  await assert.rejects(()=>check(decision,{[txId]:source,extra:source}));
  await assert.rejects(()=>check(decision,undefined,1));
});

// The reviewer's crafted ZIP (review F1, probe-zip.cjs): unzip, ditto, bsdtar and Python open the entry the central
// directory points at, while a streaming reader finds the genuine one first. Built here byte by byte.
const zlib = require('node:zlib');
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const localHeader = (name, method, crc, csize, usize) => Buffer.concat([u32(0x04034b50), u16(20), u16(0), u16(method), u16(0), u16(0x21),
  u32(crc), u32(csize), u32(usize), u16(Buffer.byteLength(name)), u16(0), Buffer.from(name)]);
const centralEntry = (name, method, crc, csize, usize, offset) => Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0), u16(method), u16(0),
  u16(0x21), u32(crc), u32(csize), u32(usize), u16(Buffer.byteLength(name)), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), Buffer.from(name)]);
/** Stored entries, except `target`: `entry(data, at)` gives its local bytes and its directory entry. */
function craftZip(files, target, entry) {
  const parts = [], directory = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const [bytes, central] = name === target ? entry(name, data, at)
      : [Buffer.concat([localHeader(name, 0, zlib.crc32(data), data.length, data.length), data]), centralEntry(name, 0, zlib.crc32(data), data.length, data.length, at)];
    parts.push(bytes);
    directory.push(central);
    at += bytes.length;
  }
  const cd = Buffer.concat(directory);
  return Buffer.concat([...parts, cd, u32(0x06054b50), u16(0), u16(0), u16(directory.length), u16(directory.length), u32(cd.length), u32(at), u16(0)]);
}
const fflate = require('fflate');

test('a ZIP whose central directory and local entries disagree is refused, even with the genuine manifest sum (review F1)', async () => {
  const verify = verifier();
  const { files, hash } = fixture();
  const texts = Object.fromEntries(await Promise.all(files.map(async f => [f.name, Buffer.from(await f.arrayBuffer()).toString()])));
  const genuine = texts['dossier.pdf'];
  // Same size as the genuine text, so every size the directory and the manifest name still fits.
  const forged = 'X'.repeat(genuine.length);
  // 1. probe-zip.cjs: the genuine text deflated, then a hidden stored entry inside the same declared size; the directory points there.
  const hidden = craftZip(texts, 'dossier.pdf', (name, data, at) => {
    const deflated = Buffer.from(fflate.deflateSync(data)), fake = Buffer.from(forged);
    const inner = localHeader(name, 0, zlib.crc32(fake), fake.length, fake.length);
    const bytes = Buffer.concat([localHeader(name, 8, zlib.crc32(data), deflated.length + inner.length + fake.length, data.length), deflated, inner, fake]);
    return [bytes, centralEntry(name, 0, zlib.crc32(fake), fake.length, fake.length, at + 30 + name.length + deflated.length)];
  });
  assert.equal(Buffer.from(fflate.unzipSync(new Uint8Array(hidden))['dossier.pdf']).toString(), forged, 'what unzip and ditto open');
  // 2. Every header where the directory points, but the local one says "stored" for deflated bytes: the readings differ.
  const method = craftZip(texts, 'dossier.pdf', (name, data, at) => {
    const deflated = Buffer.from(fflate.deflateSync(data));
    return [Buffer.concat([localHeader(name, 0, zlib.crc32(data), deflated.length, data.length), deflated]),
      centralEntry(name, 8, zlib.crc32(data), deflated.length, data.length, at)];
  });
  // 3. A header the directory does not name, between two entries it does.
  const extra = craftZip(texts, 'dossier.pdf', (name, data, at) => {
    const fake = Buffer.from(forged), spare = Buffer.concat([localHeader('notes.txt', 0, zlib.crc32(fake), fake.length, fake.length), fake]);
    return [Buffer.concat([spare, localHeader(name, 0, zlib.crc32(data), data.length, data.length), data]),
      centralEntry(name, 0, zlib.crc32(data), data.length, data.length, at + spare.length)];
  });
  for (const [label, bytes] of [['hidden entry', hidden], ['method', method], ['extra header', extra]]) {
    await assert.rejects(verify.bytes(bytes, hash, () => {}), /Invalid ZIP/, label);
  }
  // The same files in a plain archive, stored or deflated, still verify.
  const plain = craftZip(texts, undefined);
  const lines = [];
  await verify.bytes(plain, hash, line => lines.push(line));
  assert.match(lines[0], /Integrity matches/);
  await verify.bytes(fflate.zipSync(Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, Buffer.from(text)])), { level: 6 }), hash, () => {});
});

// Second round (re-review of e2f1a5a; the reviewer's generator, night/review-c1-work/probe-rr-zip.cjs). Every local
// header agrees with the directory, and unzip, bsdtar and fflate open the genuine text, yet ditto walks on after the end
// of a deflate stream and opens a hidden entry there (rr/tail.zip), and Python's zipfile takes a ZIP64 record from the 20
// bytes before the end record, here inside the comment of the last directory entry, with its own directory
// (rr/zip64-locator-elsewhere.zip).
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const commentedEntry = (name, method, crc, csize, usize, offset, comment) => {
  const entry = centralEntry(name, method, crc, csize, usize, offset);
  entry.writeUInt16LE(comment.length, 32);
  return Buffer.concat([entry, comment]);
};
/** Stored entries, except `target`: deflated, then a hidden stored entry of `forged` inside the same declared size. */
function craftTail(files, target, forged, zip64) {
  const parts = [], real = [], alt = [], fake = Buffer.from(forged);
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), crc = zlib.crc32(data);
    if (name !== target) {
      parts.push(localHeader(name, 0, crc, data.length, data.length), data);
      real.push([name, 0, crc, data.length, data.length, at]);
      alt.push(real.at(-1));
      at += 30 + name.length + data.length;
      continue;
    }
    const deflated = Buffer.from(fflate.deflateSync(data)), hidden = localHeader(name, 0, zlib.crc32(fake), fake.length, fake.length);
    const size = deflated.length + hidden.length + fake.length;
    parts.push(localHeader(name, 8, crc, size, data.length), deflated, hidden, fake);
    real.push([name, 8, crc, size, data.length, at]);
    alt.push([name, 0, zlib.crc32(fake), fake.length, fake.length, at + 30 + name.length + deflated.length]);
    at += 30 + name.length + size;
  }
  let directory = Buffer.concat(real.map(entry => centralEntry(...entry)));
  if (zip64) {
    // The comment of the last entry: the second directory, a ZIP64 end record naming it, and a locator whose offset
    // points elsewhere (Python 3.9 reads the record right before the locator).
    const head = Buffer.concat(real.slice(0, -1).map(entry => centralEntry(...entry))), second = Buffer.concat(alt.map(entry => centralEntry(...entry)));
    const altAt = at + head.length + 46 + real.at(-1)[0].length;
    const record = Buffer.concat([u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(alt.length), u64(alt.length), u64(second.length), u64(altAt)]);
    const locator = Buffer.concat([u32(0x07064b50), u32(0), u64(0), u32(1)]);
    directory = Buffer.concat([head, commentedEntry(...real.at(-1), Buffer.concat([second, record, locator]))]);
  }
  return Buffer.concat([...parts, directory, u32(0x06054b50), u16(0), u16(0), u16(real.length), u16(real.length), u32(directory.length), u32(at), u16(0)]);
}
/** `zip` with `bytes` as the extra field (offset 30) or the comment (32) of its last directory entry. */
function grown(zip, field, bytes) {
  const end = zip.length - 22, start = zip.readUInt32LE(end + 16);
  let last = start;
  for (let at = start; at < end; at += 46 + zip.readUInt16LE(at + 28)) last = at;
  const out = Buffer.concat([zip.subarray(0, end), bytes, zip.subarray(end)]);
  out.writeUInt16LE(bytes.length, last + field);
  out.writeUInt32LE(end - start + bytes.length, end + bytes.length + 12);
  return out;
}

test('review F1, second round: a hidden entry after a deflate stream, a ZIP64 record in an entry comment, and flags, extra fields, comments, disk numbers or attributes are refused, even with the genuine manifest sum', async () => {
  const verify = verifier();
  const { files, hash } = fixture();
  const texts = Object.fromEntries(await Promise.all(files.map(async f => [f.name, Buffer.from(await f.arrayBuffer()).toString()])));
  const forged = 'X'.repeat(texts['dossier.pdf'].length);
  const tail = craftTail(texts, 'dossier.pdf', forged, false), zip64 = craftTail(texts, 'dossier.pdf', forged, true);
  for (const bytes of [tail, zip64]) {
    assert.equal(Buffer.from(fflate.unzipSync(new Uint8Array(bytes))['dossier.pdf']).toString(), texts['dossier.pdf'], 'what unzip opens');
  }
  // The same ZIP64 record and second directory, with the hidden entry in the comment too: the comment starts where the
  // end record was, and no stray header comes before the directory.
  const plain = craftZip(texts, undefined), end = plain.length - 22, start = plain.readUInt32LE(end + 16), count = plain.readUInt16LE(end + 10);
  const fake = Buffer.from(forged), hidden = Buffer.concat([localHeader('dossier.pdf', 0, zlib.crc32(fake), fake.length, fake.length), fake]);
  const second = Buffer.from(plain.subarray(start, end));
  for (let at = 0; at < second.length; at += 46 + second.readUInt16LE(at + 28)) {
    if (second.toString('latin1', at + 46, at + 46 + second.readUInt16LE(at + 28)) !== 'dossier.pdf') continue;
    second.writeUInt32LE(zlib.crc32(fake), at + 16);
    second.writeUInt32LE(end, at + 42);
  }
  const record = Buffer.concat([u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(count), u64(count), u64(second.length), u64(end + hidden.length)]);
  const inComment = grown(plain, 32, Buffer.concat([hidden, second, record, u32(0x07064b50), u32(0), u64(0), u32(1)]));
  // Fields Nexus never writes, each alone.
  const set = (offset, value) => { const bytes = Buffer.from(plain); bytes.writeUInt16LE(value, offset); return bytes; };
  const field = Buffer.concat([u16(0x5455), u16(5), Buffer.from([1]), u32(0)]);
  const localExtra = craftZip(texts, 'dossier.pdf', (name, data, at) => {
    const header = localHeader(name, 0, zlib.crc32(data), data.length, data.length);
    header.writeUInt16LE(field.length, 28);
    return [Buffer.concat([header, field, data]), centralEntry(name, 0, zlib.crc32(data), data.length, data.length, at)];
  });
  for (const [label, bytes] of [['tail', tail], ['zip64 locator elsewhere', zip64], ['zip64 with the hidden entry in the comment', inComment],
    ['local flags', set(6, 0x0800)], ['directory flags', set(start + 8, 0x0800)], ['local extra field', localExtra],
    ['directory extra field', grown(plain, 30, field)], ['entry comment', grown(plain, 32, Buffer.from('note'))],
    ['disk number', set(start + 34, 1)], ['internal attributes', set(start + 36, 1)], ['external attributes', set(start + 40, 0xa1ff)]]) {
    await assert.rejects(verify.bytes(bytes, hash, () => {}), /Invalid ZIP/, label);
  }
  // The plain archive still verifies, stored, deflated at every level the site packs at, and with the site's date.
  const lines = [];
  await verify.bytes(plain, hash, line => lines.push(line));
  assert.match(lines[0], /Integrity matches/);
  for (const level of [0, 6, 9]) {
    await verify.bytes(fflate.zipSync(Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, Buffer.from(text)])),
      { level, mtime: new Date(2000, 0, 1) }), hash, () => {});
  }
});

// Third round (night/review-c1-r3.md, R3-1): bytes after the end of a deflate stream, inside the entry's declared size,
// with no local header among them. unzip and fflate open every genuine file, but ditto (Archive Utility) reads on where
// the stream ends: an end record there (V2) or a one-entry directory (V4) makes it stop after one file.
test('review C1, third round: bytes after the end of a deflate stream are refused, even with the genuine manifest sum', async () => {
  const verify = verifier();
  const { files, hash } = fixture();
  const texts = Object.fromEntries(await Promise.all(files.map(async f => [f.name, Buffer.from(await f.arrayBuffer()).toString()])));
  const endRecord = (count, size, offset) => Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(count), u16(count), u32(size), u32(offset), u16(0)]);
  /** dossier.pdf deflated, with `after(...)` right after its stream and counted in its compressed size. */
  const trailing = after => craftZip(texts, 'dossier.pdf', (name, data, at) => {
    const deflated = Buffer.from(fflate.deflateSync(data)), crc = zlib.crc32(data);
    const extra = after({ name, data, crc, at, streamEnd: at + 30 + name.length + deflated.length, deflatedLength: deflated.length });
    const size = deflated.length + extra.length;
    return [Buffer.concat([localHeader(name, 8, crc, size, data.length), deflated, extra]), centralEntry(name, 8, crc, size, data.length, at)];
  });
  const v2 = trailing(() => endRecord(0, 0, 0));
  const v4 = trailing(({ name, data, crc, at, streamEnd, deflatedLength }) => {
    const one = centralEntry(name, 8, crc, deflatedLength, data.length, at);
    return Buffer.concat([one, endRecord(1, one.length, streamEnd)]);
  });
  for (const [label, bytes] of [['an end record after the stream (V2)', v2], ['a one-entry directory after the stream (V4)', v4]]) {
    assert.equal(Buffer.from(fflate.unzipSync(new Uint8Array(bytes))['dossier.pdf']).toString(), texts['dossier.pdf'], `${label}: what unzip opens`);
    await assert.rejects(verify.bytes(bytes, hash, () => {}), /Invalid ZIP/, label);
  }
  // The same entry with nothing after its stream verifies.
  const lines = [];
  await verify.bytes(trailing(() => Buffer.alloc(0)), hash, line => lines.push(line));
  assert.match(lines[0], /Integrity matches/);
});
