// Offline minimum DATA coverage for a future Manager candidate only. Detached
// metadata cannot prove archive custody, actual access, row fidelity or recovery.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {fileURLToPath} from 'node:url';
import {reviewWeekInputs} from './regular-week-review-inventory.mjs';
import {requireProductionBackupDataScope,productionBackupTextColumnsDataEncoding} from './production-backup-pg-dump-command.mjs';
import {selectVerifiedRestoreTables} from './disaster-recovery-archive.mjs';

const schema='custodial_coverall';
const bindings='manual_application_bindings';
// Physical order, including columns added after the CREATE TABLE statement.
// The binding keeps its original 22 columns and appends one nullable UUID.
const definitions=[
 ['regular_hires','hire_id',`
  hire_id:uuid employee_id:uuid slot_id:uuid actor_id:uuid idempotency_key:text
  registration_id:uuid claimed_account_id:uuid original_request_id:uuid eligible_from:date
  display_name:text original_outcome:jsonb accepted_at:timestamptz`],
 ['regular_hire_placements','hire_id','hire_id:uuid incumbency_id:uuid placed_at:timestamptz'],
 ['regular_week_confirmations','publication_id',`
  publication_id:uuid manager_id:uuid idempotency_key:text credential_id:uuid device_id:text
  claimed_account_id:uuid request_json:jsonb request_digest:text receipt_json:jsonb
  receipt_digest:text empty_delivery_dates:date[] recorded_at:timestamptz`],
 ['regular_week_native_admissions','publication_id',`
  publication_id:uuid version_id:uuid source_id:uuid manager_id:uuid owner_xid:xid8
  source_digest:text document_digest:text body:jsonb body_digest:text`],
 ['regular_week_native_frames','publication_id,frame_start',`
  publication_id:uuid frame_start:date envelope_digest:text lunch_digest:text
  continuation_manager_id:uuid continuation_key:text continuation_xid:xid8`],
 ['regular_week_continuations','operation_id',`
  operation_id:uuid publication_id:uuid frame_start:date projection_id:uuid manager_id:uuid approving_manager_id:uuid
  idempotency_key:text credential_id:uuid device_id:text claimed_account_id:uuid
  reference_json:jsonb reference_digest:text receipt_json:jsonb receipt_digest:text
  frame_digest:text empty_delivery_dates:date[] recorded_at:timestamptz`],
 [bindings,'operation_id',`
  operation_id:uuid origin:text publication_id:uuid source_id:uuid source_digest:text
  version_id:uuid predecessor_publication_id:uuid initial_manager_id:uuid initial_idempotency_key:text
  initial_request_json:jsonb initial_receipt_json:jsonb initial_receipt_digest:text initial_projection_id:uuid
  activation_operation_id:uuid activation_receipt_json:jsonb activation_receipt_digest:text
  original_projection_id:uuid original_lunch_identity:text original_authority_revision:bigint
  frame_start:date frame_end:date created_at:timestamptz regular_week_publication_id:uuid`],
];

export function regularWeekPreservationInventory(){
 const {predecessor,additionalTables,units}=reviewWeekInputs();
 assert.equal(predecessor.expectedLedgerCount,462);
 const reviewed=units.filter(u=>!u.rollbackOnly);
 assert.equal(reviewed.length,18);
 assert.deepEqual(reviewed.slice(-10,-6).map(u=>u.file),
  ['basis','pair','stage','accept'].map(s=>'regular-week-absence-'+s+'.review.sql'));
 assert.equal(reviewed.at(-6).file,'regular-week-coverall.review.sql');
 assert.equal(reviewed.at(-5).file,'regular-week-manager-publication.review.sql');
 assert.equal(reviewed.at(-4).file,'regular-week-manager-repeat.review.sql');
 assert.equal(reviewed.at(-3).file,'regular-week-calendar.review.sql');
 assert.equal(reviewed.at(-2).file,'regular-week-issuance.review.sql');
 assert.equal(reviewed.at(-1).file,'regular-week-initial-calendar.review.sql');
 assert.deepEqual(additionalTables,definitions.slice(0,-1).map(([name])=>schema+'.'+name));
 const tables=definitions.map(([table_name,key,fields])=>({
  schema_name:schema,table_name,primary_key:key.split(','),
  columns:fields.trim().split(/\s+/).map(field=>{
   const [name,type]=field.split(':');
   return {name,generated:'',identity:'',data_type:type==='timestamptz'?'timestamp with time zone':type};
  }),
  data_file:'database/'+schema+'.'+table_name+'.jsonl',data_encoding:productionBackupTextColumnsDataEncoding,
 }));
 return {schema:'custodial.regular-week-preservation.v1',executionAuthorized:false,
  recoveryBound:false,installedState:'UNVERIFIED',predecessor,
  inputs:reviewed.map(({file,sha256})=>({file,sha256})),tables};
}

// Use both production scope checks on complete same-snapshot metadata. Check
// the Manager subset independently so consistent omission from both cannot pass.
export function compareRegularWeekBackupMetadata({namespaces,privateRelations,summary,catalog,checksumPaths}){
 const selected=requireProductionBackupDataScope(namespaces,privateRelations,catalog);
 assert.ok(isDeepStrictEqual(selected,summary?.backed_up_schemas),'Backup schema declarations differ');
 const {databaseTables}=selectVerifiedRestoreTables({summary,catalog,checksumPaths,databaseOnly:true});
 const {tables}=regularWeekPreservationInventory();
 for(const expected of tables){
  const actual=databaseTables.find(t=>t.schema_name===schema&&t.table_name===expected.table_name);
  assert.ok(actual&&Object.entries(expected).every(([key,value])=>isDeepStrictEqual(actual[key],value)),
   'Missing or changed Manager DATA member '+expected.table_name);
 }
 return {checkedTables:tables.length,checkedColumns:tables.reduce((n,t)=>n+t.columns.length,0),
  metadataOnly:true,executionAuthorized:false,recoveryBound:false,rowsVerified:false};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 assert.equal(process.argv.length,2,'This inventory takes no arguments');
 console.log(JSON.stringify(regularWeekPreservationInventory(),null,2));
}
