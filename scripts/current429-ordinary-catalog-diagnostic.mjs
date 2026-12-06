import assert from 'node:assert/strict';
import pg from 'pg';
import {isProxy} from 'node:util/types';
import {inspectVerifiedImmutableOrdinaryCatalog} from './immutable-private-data-import.mjs';

const phases = new Set(['NATIVE_SOURCE','SOURCE_SELECTION','SOURCE_TYPES','SOURCE_TABLE_SHAPES','SOURCE_ROW_BUDGET',
  'SOURCE_ENUM_COLUMNS','CATALOG_QUERY','CATALOG_ROWS','CATALOG_SCOPE','CATALOG_TABLE_SHAPES','ORIGINAL_MEMBER_BOUNDS']);
const issues = new Set(['MISSING_RELATION','RELATION_SHAPE','DROPPED_COLUMN','TYPE_IO','COLUMN_LAYOUT','PRIMARY_KEY','EXTRA_RELATION','PRINCIPAL','RESTORE_CONTROL_OWNER','TRANSACTION_SETTINGS','SEARCH_PATH','FLOAT_DIGITS','WIRE_BOUND','DECODED_BOUND','ROW_BOUND']);

export function catalogRefusal(error) {
  if (!error || typeof error !== 'object' || isProxy(error)) return null;
  const field = name => Object.getOwnPropertyDescriptor(error,name)?.value;
  const check = field('check'), issue = field('catalog_issue'), digest = field('relation_sha256'), state = field('sql_state');
  if (field('code') !== 'ORDINARY_CATALOG_ADMISSION_REFUSED' || !phases.has(check)) return null;
  return {check, ...(issues.has(issue) ? {catalog_issue:issue} : {}),
    ...(typeof digest==='string' && /^[a-f0-9]{64}(?![\s\S])/.test(digest) ? {relation_sha256:digest} : {}),
    ...(typeof state==='string' && /^[A-Z0-9]{5}(?![\s\S])/.test(state) ? {sql_state:state} : {})};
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
    return receipt;
  } finally {
    try {if (began) assert.equal((await db.query('rollback')).command,'ROLLBACK');}
    finally {await db.end();}
    await verifyTarget();
  }
}
