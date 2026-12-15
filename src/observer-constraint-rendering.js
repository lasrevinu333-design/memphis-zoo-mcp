import assert from 'node:assert/strict';

export const DIGEST_DEPENDENCIES = `select n.nspname::text as schema_name, c.relname::text as table_name, con.conname::text as constraint_name, p.proargtypes::text as args, p.prorettype::integer as return_type, e.extname::text as extension_name, pn.nspname::text as function_schema, d.deptype::text as dependency_type from pg_constraint con
 join pg_class c on c.oid=con.conrelid
 join pg_namespace n on n.oid=c.relnamespace
 join pg_depend d on d.classid='pg_constraint'::regclass and d.objid=con.oid and d.refclassid='pg_proc'::regclass
 join pg_proc p on p.oid=d.refobjid
 join pg_namespace pn on pn.oid=p.pronamespace left
 join pg_depend pd on pd.classid='pg_proc'::regclass and pd.objid=p.oid and pd.refclassid='pg_extension'::regclass and pd.deptype='e' left
 join pg_extension e on e.oid=pd.refobjid
 where n.nspname in ('public','custodial_employment','custodial_coverall','custodial_leadership_private') and p.proname='digest' order by schema_name,table_name,constraint_name`;

// Postgres omits the schema on visible functions. Only canonicalize the
// application checksum expression after verifying the referenced function
// in this snapshot. No conversions in literals, casts or arbitrary text.
const checksum = /^(CHECK \([a-z0-9_ ()=<>.]+\bencode\()(extensions\.)?digest\((?:[a-z_][a-z0-9_]*|convert_to\([a-z_][a-z0-9_]*, 'UTF8'::name\)), 'sha256'::text\), 'hex'::text\)\)$/;
const key = row => JSON.stringify([row.schema_name,row.table_name,row.constraint_name]);
export async function renderChecks(rows, read) {
  const matching = rows.filter(row => row.constraint_type === 'c' && checksum.test(row.definition));
  if (!matching.length) return rows;
  const result = await read(DIGEST_DEPENDENCIES);
  assert.ok(result.ok === true && result.response_truncated === false &&
    result.row_limit_truncated === false && Array.isArray(result.rows), 'Incomplete checksum bindings');
  const bound = new Set();
  for (const row of result.rows) {
    assert.ok(row.dependency_type === 'n' && row.extension_name === 'pgcrypto' &&
      row.function_schema === 'extensions' && row.args === '17 25' && row.return_type === 17,
      'Unexpected digest dependency');
    assert.ok(!bound.has(key(row)), 'Ambiguous digest dependency');
    bound.add(key(row));
  }
  assert.deepEqual(matching.map(key).sort(), [...bound].sort(), 'Checksum dependency coverage changed');
  return rows.map(row => {
    if (row.constraint_type !== 'c' || !checksum.test(row.definition)) return row;
    const canonical = row.definition.replace('encode(extensions.digest(', 'encode(digest(');
    return {...row, definition: canonical};
  });
}
