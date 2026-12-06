import assert from 'node:assert/strict';
import test from 'node:test';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {isSingleActivationPacket,verifySinglePacketMember} from './immutable-streamed-packet-readback.mjs';
import {encodeProductionBackupTextColumnsDataRow} from './production-backup-pg-dump-command.mjs';

const table = {schema_name:'custodial_coverall',table_name:'activation_packets',primary_key:['packet_id'],
  columns:[{name:'packet_id',data_type:'uuid'}],row_count:'1',data_file:'database/custodial_coverall.activation_packets.jsonl'};
const raw = '{"body":"'+'x'.repeat(256*1024-10)+'🦒'+String.raw`\t\n\"\\`+'﻿"}';
const wire = Buffer.from(encodeProductionBackupTextColumnsDataRow(raw)+'\n');

function fixture({archive=wire, native=Buffer.from(raw), count='1', trim=false, stale=false, corrupt=false}={}) {
  let closed = false;
  const stream = Readable.from((function*() {
    for(let at=0;at<archive.length;at+=16001) yield archive.subarray(at,at+16001);
  })());
  const verified=Promise.resolve({bytes:archive.length+(corrupt?1:0),data_file:table.data_file,
    sha256:createHash('sha256').update(archive).digest('hex')});
  const member={table,stream,verified,close:async()=>{closed=true;}};
  const read=async(sql,params)=>{
    if (!params) return [{count}];
    const [start,size]=params;
    assert.match(sql,/from only custodial_coverall\.activation_packets/);
    assert.ok(size<=256*1024);
    return [{size:native.length,part:native.subarray(start-1,start-1+size-(trim?1:0))}];
  };
  let calls=0;
  const source=()=>{if(stale && ++calls===5)throw Error('Source changed');};
  return {run:()=>verifySinglePacketMember(member,table,source,read),
    inspect:()=>verifySinglePacketMember(member,table,source),closed:()=>closed};
}

test('packet match uses the producer wire with a four-byte character split across native slices',async()=>{
  assert.equal(raw.indexOf('🦒'),256*1024-1);
  const f=fixture();
  assert.deepEqual(await f.run(),{current_rows:'1',missing_rows:'0',extra_rows:'0'});
  assert.ok(f.closed());
  assert.equal(await fixture().inspect(),null);
  assert.ok(isSingleActivationPacket(table));
  for (const change of [{schema_name:'public'},{table_name:'other'},{row_count:'2'},{primary_key:[]},{columns:[]}])
    assert.equal(isSingleActivationPacket({...table,...change}),false);
});

test('packet verification refuses changed bytes, count, native reads, source and EOF',async()=>{
  for(const index of [1,65537,wire.length-3]){
    const archive=Buffer.from(wire);archive[index]^=1;
    const f=fixture({archive});await assert.rejects(f.run());assert.ok(f.closed());
  }
  for(const options of [{count:'0'},{count:'2'},{trim:true},{stale:true},{corrupt:true},
    {archive:wire.subarray(0,-1)},{archive:Buffer.concat([wire,wire])},
    {native:Buffer.concat([Buffer.from(raw),Buffer.from('z')])},{native:Buffer.from([0xff])}]){
    const f=fixture(options);await assert.rejects(f.run());assert.ok(f.closed());
  }
});
