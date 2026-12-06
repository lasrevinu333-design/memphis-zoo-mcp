import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';

const sliceBytes = 1024 * 1024;
const ordinaryWireLimit = 8 * 1024 * 1024;
const schemas = new Set(['auth','public','custodial_coverall','custodial_employment','custodial_leadership_private']);

function quoted(identifier) {
  assert.ok(typeof identifier === 'string' && identifier.length && Buffer.byteLength(identifier)<=63
    && !/[\u0000-\u001f\u007f]/.test(identifier));
  return '"' + identifier.replaceAll('"','""') + '"';
}

// The writer serializes native PostgreSQL text with JSON.stringify and one LF.
// Decode complete UTF-8 scalars before escaping; a split byte sequence must
// never become two replacement characters or a split surrogate pair.
async function* nativeWire(table, read) {
  assert.ok(schemas.has(table.schema_name) && table.primary_key.length && table.primary_key.every(
    key => table.columns.some(column => column.name === key)));
  const target = [table.schema_name,table.table_name].map(quoted).join('.');
  const order = table.primary_key.map(key => 't.'+quoted(key)).join(',');
  const count = await read('select count(*)::text as count from only '+target);
  assert.ok(count.length === 1 && count[0].count === table.row_count, 'Restored row count differs');
  const sliceSql = `with original as materialized (
    select (t.*)::${target} as original_row from only ${target} t order by ${order} offset $1::bigint limit 1
  ), image as materialized (
    select pg_catalog.convert_to(custodial_dr.immutable_import_text_projection(original_row), 'UTF8') as bytes from original
  ) select pg_catalog.octet_length(bytes) as size,
    pg_catalog.substr(bytes, $2::integer, $3::integer) as part from image`;
  const rows = BigInt(table.row_count);
  for (let i=0n; i<rows; i++) {
    yield Buffer.from('"');
    const decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
    let offset = 0, size;
    do {
      const result = await read(sliceSql, [String(i), offset + 1, sliceBytes]);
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
}

// The caller supplies the authenticated member and owns the stable native
// context. A diagnostic witnesses only the complete source file. A full
// comparison additionally requires identical bytes and EOF on both sides.
export async function inspectKeyedMemberWire(member, table, source, read) {
  const target = read ? nativeWire(table, read) : null;
  const utf8 = new TextDecoder('utf-8', {fatal:true});
  let expected = Buffer.alloc(0), bytes = 0, last = -1, lines = 0, lineBytes = 0, oversized = false;
  try {
    assert.ok(isDeepStrictEqual(member.table, table) && schemas.has(table.schema_name) && table.primary_key.length);
    const iterator = member.stream[Symbol.asyncIterator]();
    for (;;) {
      source();
      const next = await iterator.next();
      source();
      if (next.done) break;
      const chunk = next.value;
      assert.ok(Buffer.isBuffer(chunk) && chunk.length > 0 && chunk.length <= 2 * 65536);
      utf8.decode(chunk, {stream:true});
      for (let at=0; at<chunk.length;) {
        if (!lineBytes) assert.equal(chunk[at], 34);
        const lf = chunk.indexOf(10,at);
        const end = lf < 0 ? chunk.length : lf+1;
        lineBytes += end-at;
        assert.ok(Number.isSafeInteger(lineBytes));
        if (lineBytes > ordinaryWireLimit) oversized = true;
        if (lf >= 0) {
          assert.equal(lf === 0 ? last : chunk[lf-1], 34);
          assert.ok(lineBytes >= 3);
          lines++;
          lineBytes = 0;
        }
        at=end;
      }
      last = chunk.at(-1);
      bytes += chunk.length;
      assert.ok(Number.isSafeInteger(bytes));
      for (let at = 0; target && at < chunk.length;) {
        if (!expected.length) {
          source();
          const part = await target.next();
          source();
          assert.ok(!part.done, 'Restored table ended early');
          expected = part.value;
        }
        const n = Math.min(expected.length, chunk.length-at);
        assert.ok(expected.subarray(0,n).equals(chunk.subarray(at,at+n)), 'Restored table differs from signed member');
        expected = expected.subarray(n);
        at += n;
      }
    }
    assert.equal(utf8.decode(), '');
    assert.ok(!lineBytes && String(lines) === table.row_count);
    const eof = await member.verified;
    source();
    assert.ok(eof.bytes === bytes && eof.data_file === table.data_file && typeof eof.sha256 === 'string' && /^[a-f0-9]{64}(?![\s\S])/.test(eof.sha256));
    if (target) {
      assert.ok(!expected.length && (await target.next()).done, 'Restored table contains extra bytes');
      source();
      return {current_rows:table.row_count, missing_rows:'0', extra_rows:'0'};
    }
    return {oversized};
  } finally {
    member.stream.destroy();
    try { await target?.return(); } finally { await member.close(); }
    source();
  }
}
