import assert from 'node:assert/strict';

// The backup writer orders records by their native primary key. A disjoint
// range per batch lets PostgreSQL compare whole typed rows with EXCEPT ALL.
// No row is hashed, sampled or written to another store.
export function createKeyedRowReadback(table, read) {
  assert.ok(['auth','public','custodial_coverall','custodial_employment','custodial_leadership_private'].includes(table.schema_name));
  const identifier = name => {
    assert.equal(typeof name, 'string');
    assert.ok(name && Buffer.byteLength(name) <= 63 && !/[\u0000-\u001f\u007f]/.test(name));
    return '"' + name.replaceAll('"', '""') + '"';
  };
  const target = [table.schema_name, table.table_name].map(identifier).join('.');
  assert.ok(table.primary_key.length && table.primary_key.every(key => table.columns.some(column => column.name === key)));
  const keys = table.primary_key.map(identifier);
  const tuple = relation => 'row(' + keys.map(key => relation + '.' + key).join(',') + ')';
  const rowKey = tuple('(s.image)');
  const targetKey = tuple('t');
  const lower = tuple('(bounds.low)');
  const upper = tuple('(bounds.high)');
  const decode = raw => 'custodial_dr.immutable_import_text_record(null::' + target + ',' + raw + ')';
  const project = row => 'custodial_dr.immutable_import_text_projection(' + row + ') collate "C"';
  let batch = [], bytes = 0, previous = null;
  let original = 0n, scanned = 0n, missing = 0n, extra = 0n;
  const decimal = value => {
    assert.equal(typeof value, 'string');
    assert.match(value, /^(?:0|[1-9][0-9]{0,18})(?![\s\S])/);
    return BigInt(value);
  };

  async function flush() {
    if (!batch.length) return;
    const first = previous === null;
    const range = key => (first ? '' : key + ' > ' + lower + ' and ') + key + ' <= ' + upper;
    const statement = `with source as materialized (
      select raw.ordinal, ${decode('raw.value')} as image
      from pg_catalog.unnest($1::text[]) with ordinality raw(value,ordinal)
    ), bounds as materialized (
      select ${first ? 'null::' + target : decode('$2::text')} as low,
        (select image from source order by ordinal desc limit 1) as high
    ), expected as materialized (
      select ${project('s.image')} as value, (${range(rowKey)}) is true as in_range
      from source s cross join bounds
    ), actual as materialized (
      select ${project('t')} as value from only ${target} t cross join bounds where ${range(targetKey)}
    ), missing as (select value from expected except all select value from actual),
    extra as (select value from actual except all select value from expected)
    select (select count(*)::text from expected) as original_rows,
      (select bool_and(in_range) from expected) as source_in_range,
      (select count(*)::text from actual) as current_rows,
      (select count(*)::text from missing) as missing_rows,
      (select count(*)::text from extra) as extra_rows`;
    const result = await read(statement, first ? [batch] : [batch, previous]);
    assert.equal(result.length, 1);
    const counts = result[0];
    assert.equal(counts.source_in_range, true, 'Original primary-key ranges overlap or are out of order');
    const n = decimal(counts.original_rows), m = decimal(counts.missing_rows);
    const actual = decimal(counts.current_rows), x = decimal(counts.extra_rows);
    assert.equal(n, BigInt(batch.length));
    assert.ok(m <= n && x <= actual && n - m === actual - x);
    original += n; scanned += actual; missing += m; extra += x;
    previous = batch.at(-1);
    batch = [];
    bytes = 0;
  }
  return {
    add(raw) {
      const size = Buffer.byteLength(raw, 'utf8');
      assert.ok(size <= 8 * 1024 * 1024, 'A single row exceeds the existing decoded comparison budget');
      if (batch.length && (batch.length >= 2048 || bytes + size > 512 * 1024)) {
        return flush().then(() => { batch.push(raw); bytes = size; });
      }
      batch.push(raw);
      bytes += size;
    },
    async finish() {
      await flush();
      const result = await read(`select count(*)::text as current_rows from only ${target}`);
      assert.equal(result.length, 1);
      const total = decimal(result[0].current_rows);
      assert.ok(total >= scanned);
      assert.equal(original.toString(), table.row_count);
      extra += total - scanned;
      assert.equal(original - missing, total - extra);
      previous = null;
      return {current_rows: total.toString(), missing_rows: missing.toString(), extra_rows: extra.toString()};
    },
  };
}

// The decoder can carry one partial line across chunks. Enforce the old wire
// budget on each line before a large signed member reaches that decoder.
export function trackKeyedWireLines() {
  let pending = 0;
  return chunk => {
    let offset = 0;
    while (offset < chunk.length) {
      const end = chunk.indexOf(10, offset);
      pending += (end === -1 ? chunk.length : end + 1) - offset;
      if (pending > 16 * 1024 * 1024) return false;
      if (end === -1) break;
      pending = 0;
      offset = end + 1;
    }
    return true;
  };
}
