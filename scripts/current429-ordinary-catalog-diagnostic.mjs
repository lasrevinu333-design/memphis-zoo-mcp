import assert from 'node:assert/strict';
import pg from 'pg';
import {isProxy} from 'node:util/types';
import {readVerifiedPrivateImportSource} from './disaster-recovery-archive.mjs';
import {inspectVerifiedImmutableOrdinaryCatalog} from './immutable-private-data-import.mjs';

const phases = new Set(['NATIVE_SOURCE','SOURCE_SELECTION','SOURCE_TYPES','SOURCE_TABLE_SHAPES','SOURCE_ROW_BUDGET',
  'SOURCE_ENUM_COLUMNS','CATALOG_QUERY','CATALOG_ROWS','CATALOG_SCOPE','CATALOG_TABLE_SHAPES','ORIGINAL_MEMBER_BOUNDS']);
const issues = new Set(['MISSING_RELATION','RELATION_SHAPE','DROPPED_COLUMN','TYPE_IO','COLUMN_LAYOUT','PRIMARY_KEY','EXTRA_RELATION','PRINCIPAL','RESTORE_CONTROL_OWNER','TRANSACTION_SETTINGS','SEARCH_PATH','FLOAT_DIGITS','WIRE_BOUND','DECODED_BOUND','ROW_BOUND']);

function boundedMemberFailures(members) {
  if (isProxy(members) || !Array.isArray(members) || members.length===0 || members.length>4096) return null;
  const safe=[];
  for (let i=0; i<members.length; i++) {
    const entry=Object.getOwnPropertyDescriptor(members,i)?.value;
    if (!entry || typeof entry!=='object' || isProxy(entry)) return null;
    const issue=Object.getOwnPropertyDescriptor(entry,'issue')?.value;
    const relation=Object.getOwnPropertyDescriptor(entry,'relation')?.value;
    if (!['WIRE_BOUND','DECODED_BOUND','ROW_BOUND'].includes(issue) ||
        typeof relation!=='string' || !/^[a-f0-9]{64}(?![\s\S])/.test(relation)) return null;
    safe.push({issue,relation});
  }
  return safe;
}

export function catalogRefusal(error) {
  if (!error || typeof error !== 'object' || isProxy(error)) return null;
  const field = name => Object.getOwnPropertyDescriptor(error,name)?.value;
  const check = field('check'), issue = field('catalog_issue'), digest = field('relation_sha256'), state = field('sql_state');
  if (field('code') !== 'ORDINARY_CATALOG_ADMISSION_REFUSED' || !phases.has(check)) return null;
  const bounds=check==='ORIGINAL_MEMBER_BOUNDS' && boundedMemberFailures(field('member_bounds'));
  return {check, ...(bounds ? {member_bounds:bounds} : {}), ...(issues.has(issue) ? {catalog_issue:issue} : {}),
    ...(typeof digest==='string' && /^[a-f0-9]{64}(?![\s\S])/.test(digest) ? {relation_sha256:digest} : {}),
    ...(typeof state==='string' && /^[A-Z0-9]{5}(?![\s\S])/.test(state) ? {sql_state:state} : {})};
}

// Source counts only. The operational planner still selects the actual insert
// path after authenticating its own target, foreign keys, trigger and rule data.
export function ordinaryCatalogWorkload(tables, expectedTables) {
  const scopes = new Set(['public','auth','custodial_employment','custodial_coverall','custodial_leadership_private']);
  const hot = new Set(['daily_schedule_assignments','msg_message_audit','msg_receipts','msg_messages']);
  const seen = new Set();
  let total = 0n, context = null, guarded = 0n;
  const own = (object, key) => Object.getOwnPropertyDescriptor(object, key)?.value;
  const requireCount = ok => assert.ok(ok, 'Verified ordinary catalog counts unavailable');
  requireCount(!isProxy(tables) && Array.isArray(tables) && Number.isSafeInteger(expectedTables) && expectedTables>0);
  for (let i=0; i<tables.length; i++) {
    const row = own(tables,i);
    requireCount(row && typeof row==='object' && !isProxy(row));
    const schema = own(row,'schema_name'), name = own(row,'table_name');
    requireCount(typeof schema==='string' && typeof name==='string' && name.length>0);
    if (!scopes.has(schema)) continue;
    const key = JSON.stringify([schema,name]), count = own(row,'row_count');
    requireCount(!seen.has(key) && typeof count==='string' && /^(0|[1-9][0-9]{0,18})(?![\s\S])/.test(count));
    seen.add(key);
    const rows = BigInt(count);
    requireCount(rows<=9223372036854775807n);
    total += rows;
    if (schema==='custodial_leadership_private' && name==='request_contexts') context=rows;
    if (schema==='public' && hot.delete(name)) guarded+=rows;
  }
  requireCount(seen.size===expectedTables && context!==null && hot.size===0);
  return Object.freeze({ordinary_source_rows:String(total), request_context_rows:String(context),
    four_guarded_table_rows:String(guarded)});
}

export async function checkIsolatedOrdinaryCatalog({connectionString, verifiedArchive, runId, verifyTarget}) {
  const url = new URL(connectionString);
  assert.match(runId, /^[1-9][0-9]*$/);
  assert.equal(url.protocol,'postgresql:');
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(url.username,'postgres');
  assert.equal(url.pathname,'/mz_schema_rebuild_'+runId);
  assert.match(url.port,/^[1-9][0-9]{0,4}$/);
  assert.equal(url.search+url.hash,'');
  await verifyTarget();
  const db = new pg.Client({connectionString,connectionTimeoutMillis:10000,statement_timeout:60000});
  let began = false;
  try {
    await db.connect();
    await db.query('begin isolation level repeatable read read only');
    began = true;
    await db.query('set local search_path=pg_catalog,pg_temp');
    await db.query('set local row_security=off');
    await db.query('set local extra_float_digits=3');
    const receipt = await inspectVerifiedImmutableOrdinaryCatalog({db,verifiedArchive});
    assert.equal(receipt.scope,'ORDINARY_CATALOG_ONLY');
    assert.equal(receipt.rows_compared,0);
    const source = readVerifiedPrivateImportSource(verifiedArchive);
    const workload = ordinaryCatalogWorkload(source.selection.databaseTables, receipt.tables);
    return Object.freeze({...receipt, workload});
  } finally {
    try {if (began) assert.equal((await db.query('rollback')).command,'ROLLBACK');}
    finally {await db.end();}
    await verifyTarget();
  }
}
