import assert from 'node:assert/strict';
import test from 'node:test';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {inspectKeyedMemberWire} from './immutable-streamed-row-readback.mjs';
import {encodeProductionBackupTextColumnsDataRow} from './production-backup-pg-dump-command.mjs';

const table = {schema_name:'custodial_coverall',table_name:'activation_packets',primary_key:['packet_id'],
  columns:[{name:'packet_id',data_type:'uuid'}],row_count:'1',data_file:'database/custodial_coverall.activation_packets.jsonl'};
const raw = '{"body":"'+'x'.repeat(1024*1024-10)+'🦒'+String.raw`\t\n\"\\`+'﻿"}';
const wire = Buffer.from(encodeProductionBackupTextColumnsDataRow(raw)+'\n');

function fixture({archive=wire, native=[Buffer.from(raw)], count='1', selection=table, trim=false, stale=false, corrupt=false}={}) {
  let closed = false;
  const stream = Readable.from((function*() {
    for(let at=0;at<archive.length;at+=16001) yield archive.subarray(at,at+16001);
  })());
  const verified=Promise.resolve({bytes:archive.length+(corrupt?1:0),data_file:table.data_file,
    sha256:createHash('sha256').update(archive).digest('hex')});
  const member={table:selection,stream,verified,close:async()=>{closed=true;}};
  const read=async(sql,params)=>{
    if (!params) return [{count}];
    const [row,start,size]=params;
    assert.match(sql,/from only "custodial_coverall"\."activation_packets" t order by t\."packet_id"/);
    assert.ok(size<=1024*1024);
    return [{size:native[row].length,part:native[row].subarray(start-1,start-1+size-(trim?1:0))}];
  };
  let calls=0;
  const source=()=>{if(stale && ++calls===5)throw Error('Source changed');};
  return {run:()=>inspectKeyedMemberWire(member,selection,source,read),
    inspect:()=>inspectKeyedMemberWire(member,selection,source),closed:()=>closed};
}

test('ordered row comparison uses the producer wire with a four-byte character split across native slices',async()=>{
  assert.equal(raw.indexOf('🦒'),1024*1024-1);
  const f=fixture();
  assert.deepEqual(await f.run(),{current_rows:'1',missing_rows:'0',extra_rows:'0'});
  assert.ok(f.closed());
  assert.deepEqual(await fixture().inspect(),{oversized:false});
  const large=Buffer.from(encodeProductionBackupTextColumnsDataRow(JSON.stringify({body:'z'.repeat(8388609)}))+'\n');
  assert.deepEqual(await fixture({archive:large}).inspect(),{oversized:true});
  const selection={...table,row_count:'2'};
  const second=Buffer.from('{"id":"two"}');
  const two=Buffer.concat([wire,Buffer.from(encodeProductionBackupTextColumnsDataRow(second.toString())+'\n')]);
  const f2=fixture({selection,count:'2',archive:two,native:[Buffer.from(raw),second]});
  assert.deepEqual(await f2.run(),{current_rows:'2',missing_rows:'0',extra_rows:'0'});
  await assert.rejects(fixture({selection,count:'2',archive:two,native:[second,Buffer.from(raw)]}).run());
  for (const change of [{schema_name:'other'},{row_count:'2'},{primary_key:[]},{columns:[]}])
    await assert.rejects(fixture({selection:{...table,...change}}).run());
});

test('streamed verification refuses changed bytes, count, native reads, source and EOF',async()=>{
  for(const index of [1,65537,wire.length-3]){
    const archive=Buffer.from(wire);archive[index]^=1;
    const f=fixture({archive});await assert.rejects(f.run());assert.ok(f.closed());
  }
  for(const options of [{count:'0'},{count:'2'},{trim:true},{stale:true},{corrupt:true},
    {archive:wire.subarray(0,-1)},{archive:Buffer.concat([wire,wire])},
    {native:[Buffer.concat([Buffer.from(raw),Buffer.from('z')])]},{native:[Buffer.from([0xff])]}]){
    const f=fixture(options);await assert.rejects(f.run());assert.ok(f.closed());
  }
});
