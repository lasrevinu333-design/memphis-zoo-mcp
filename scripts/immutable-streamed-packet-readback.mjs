import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';

const sliceBytes = 256 * 1024;
const countSql = 'select count(*)::text as count from only custodial_coverall.activation_packets';
const sliceSql = `with packet as materialized (
  select pg_catalog.convert_to(custodial_dr.immutable_import_text_projection(t), 'UTF8') as image
  from only custodial_coverall.activation_packets t
) select pg_catalog.octet_length(image) as size,
    pg_catalog.substr(image, $1::integer, $2::integer) as part from packet`;

export function isSingleActivationPacket(table) {
  return table.schema_name === 'custodial_coverall' && table.table_name === 'activation_packets'
    && table.row_count === '1' && table.primary_key.length === 1 && table.primary_key[0] === 'packet_id'
    && table.columns.some(column => column.name === 'packet_id' && column.data_type === 'uuid');
}

// The writer serializes native PostgreSQL text with JSON.stringify and one LF.
// Decode complete UTF-8 scalars before escaping; a split byte sequence must
// never become two replacement characters or a split surrogate pair.
async function* nativeWire(read) {
  const count = await read(countSql);
  assert.ok(count.length === 1 && count[0].count === '1', 'Expected exactly one restored activation packet');
  yield Buffer.from('"');
  const decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
  let offset = 0, size;
  do {
    const result = await read(sliceSql, [offset + 1, sliceBytes]);
    assert.equal(result.length, 1);
    const row = result[0];
    assert.ok(Number.isInteger(row.size) && row.size > 0 && row.size <= 2147483647);
    size ??= row.size;
    assert.equal(row.size, size);
    assert.ok(Buffer.isBuffer(row.part) && row.part.length === Math.min(sliceBytes, size-offset));
    const text = decoder.decode(row.part, {stream:true});
    if (text.length) yield Buffer.from(JSON.stringify(text).slice(1,-1));
    offset += row.part.length;
  } while (offset < size);
  assert.equal(decoder.decode(), '');
  yield Buffer.from('"\n');
}

// The caller supplies the authenticated member and owns the stable native
// context. A diagnostic witnesses only the complete source file. A full
// comparison additionally requires identical bytes and EOF on both sides.
export async function verifySinglePacketMember(member, table, source, read) {
  const target = read ? nativeWire(read) : null;
  const utf8 = new TextDecoder('utf-8', {fatal:true});
  let expected = Buffer.alloc(0), bytes = 0, last = -1, lines = 0;
  try {
    assert.ok(isSingleActivationPacket(table) && isDeepStrictEqual(member.table, table));
    const iterator = member.stream[Symbol.asyncIterator]();
    for (;;) {
      source();
      const next = await iterator.next();
      source();
      if (next.done) break;
      const chunk = next.value;
      assert.ok(Buffer.isBuffer(chunk) && chunk.length > 0 && chunk.length <= 2 * 65536);
      if (bytes === 0) assert.equal(chunk[0], 34);
      utf8.decode(chunk, {stream:true});
      for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, at+1)) {
        assert.equal(++lines, 1);
        assert.equal(at === 0 ? last : chunk[at-1], 34);
        assert.equal(at, chunk.length-1);
      }
      assert.ok(!bytes || last !== 10);
      last = chunk.at(-1);
      bytes += chunk.length;
      assert.ok(Number.isSafeInteger(bytes));
      for (let at = 0; target && at < chunk.length;) {
        if (!expected.length) {
          source();
          const part = await target.next();
          source();
          assert.ok(!part.done, 'Restored activation packet ended early');
          expected = part.value;
        }
        const n = Math.min(expected.length, chunk.length-at);
        assert.ok(expected.subarray(0,n).equals(chunk.subarray(at,at+n)), 'Activation packet differs from signed member');
        expected = expected.subarray(n);
        at += n;
      }
    }
    assert.equal(utf8.decode(), '');
    assert.ok(lines === 1 && last === 10);
    const eof = await member.verified;
    source();
    assert.ok(eof.bytes === bytes && eof.data_file === table.data_file && typeof eof.sha256 === 'string' && /^[a-f0-9]{64}(?![\s\S])/.test(eof.sha256));
    if (target) {
      assert.ok(!expected.length && (await target.next()).done, 'Restored activation packet contains extra bytes');
      source();
      return {current_rows:'1', missing_rows:'0', extra_rows:'0'};
    }
    return null;
  } finally {
    member.stream.destroy();
    try { await target?.return(); } finally { await member.close(); }
    source();
  }
}
