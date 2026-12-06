import assert from 'node:assert/strict';
import {pipeline} from 'node:stream/promises';
import {createRestoreRowLineBatchDecoder,createRestoreRowUtf8Guard,decodeRestoreTableRowLine,openVerifiedRestoreTableData} from './disaster-recovery-archive.mjs';
import {trackKeyedWireLines} from './immutable-keyed-row-readback.mjs';

// Read only the authenticated member, using the same decoder and EOF witness
// as the full comparison. This preflight never compares or certifies target DATA.
export async function measureOriginalComparisonBounds(archive,table,keyed) {
  const member=openVerifiedRestoreTableData(archive,table.schema_name,table.table_name);
  const guard=createRestoreRowUtf8Guard(), decoder=createRestoreRowLineBatchDecoder();
  const wireAllowed=trackKeyedWireLines();
  let encoded=0, rawBytes=0, count=0, issue=null;
  guard.on('data',chunk=>{
    encoded+=chunk.length;
    if (!(keyed ? wireAllowed(chunk) : encoded<=16777216)) issue??='WIRE_BOUND';
  });
  const done=pipeline(member.stream,guard,decoder);
  done.catch(()=>{});
  try {
    for await (const batch of decoder) {
      for (const line of batch) {
        const raw=decodeRestoreTableRowLine(line,member.table), size=Buffer.byteLength(raw,'utf8');
        rawBytes+=size;count++;
        if ((keyed ? size : rawBytes)>8388608) issue??='DECODED_BOUND';
        if (!keyed && count>65536) issue??='ROW_BOUND';
      }
    }
    await done;
    const eof=await member.verified;
    assert.equal(eof.bytes,encoded);
    assert.equal(eof.data_file,table.data_file);
    assert.equal(String(count),table.row_count);
    return issue;
  } finally {
    member.stream.destroy();guard.destroy();decoder.destroy();
    try {await done;} finally {await member.close();}
  }
}
