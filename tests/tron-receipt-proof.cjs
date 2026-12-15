/* eslint-disable @typescript-eslint/no-require-imports */
const test=require('node:test');
const assert=require('node:assert/strict');
const {matchTronReceipt}=require('../src/lib/tron/receipt-proof.cjs');
const {default:bs58}=require('bs58');
const txId='b'.repeat(64),from='TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm',to='TA9pkx4DFxrEw8JZzUtyDrh2uAat1LDuJL';
const topic=addr=>Buffer.from(bs58.decode(addr)).subarray(1,21).toString('hex').padStart(64,'0');
const log={address:'41a614f803b6fd780986a42c78ec9c7f77e6ded13c',topics:[
  'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',topic(from),topic(to)],data:'f'.repeat(64)};
const row={txId,from,to,timestamp:12345,amountUnits:BigInt('0x'+log.data).toString(),direction:'outgoing'};
const source={id:txId,blockNumber:120,blockTimeStamp:row.timestamp,receipt:{result:'SUCCESS'},log:[{address:'unrelated'},log]};
test('TRON log matching checks whole receipt positions, uint256, self transfers and ambiguous identical events',async()=>{
  const match=(r,rows=[row])=>matchTronReceipt(JSON.stringify(r),txId,from,rows);
  assert.deepEqual(await match(source),{block:120,indexes:[1]});
  const repeated={...source,log:[log,{address:'other'},log]};
  assert.deepEqual((await match(repeated,[{...row,eventIndex:2},{...row,eventIndex:0}])).indexes,[2,0]);
  await assert.rejects(()=>match(repeated));
  await assert.rejects(()=>match(source,[row,row]));
  assert.deepEqual((await match({...source,log:[{...log,topics:[log.topics[0],topic(from),topic(from)]}]},[{...row,to:from,direction:'self'}])).indexes,[0]);
});
test('TRON log matching rejects failed execution, changed direction, counterfeit token and mismatched source fields',async()=>{
  for(const patch of [{},{id:'c'.repeat(64)},{receipt:{}},{receipt:{result:'REVERT'}},{result:'FAILED'},{blockNumber:-1},{blockTimeStamp:12346},
    {log:[{...log,address:'a'.repeat(40)}]}, {log:[{...log,topics:[...log.topics,'0'.repeat(64)]}]},{log:[{...log,data:'0'}]}]){
    await assert.rejects(()=>matchTronReceipt(JSON.stringify(Object.keys(patch).length?{...source,...patch}:{}),txId,from,[row]));
  }
  for(const patch of [{direction:'incoming'},{amountUnits:'0'},{eventIndex:0},{from:to},{to:to.slice(0,-1)+'M'}]){
    await assert.rejects(()=>matchTronReceipt(JSON.stringify(source),txId,from,[{...row,...patch}]));
  }
});
