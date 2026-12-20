import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';

// The path recorded in an old packet is only provenance. Never open it.
export function historicalBaseBytes(config){
 const path=process.env.STATIC_WEEKLY_BASE_PACKET_PATH;
 assert.ok(path&&isAbsolute(path),'Supply the frozen test packet via STATIC_WEEKLY_BASE_PACKET_PATH');
 const bytes=readFileSync(path);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),config.basePacket.sha256,
  'Historical test packet does not match its frozen digest');
 return bytes;
}
