import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {productionBackupAllowedDataSchemas as schemas} from './production-backup-pg-dump-command.mjs';
import {regularWeekPreservationInventory,compareRegularWeekBackupMetadata as compare} from './regular-week-preservation.mjs';

const {tables}=regularWeekPreservationInventory();
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('ordered column types and primary keys match the original CREATE and both ALTER sources',()=>{
 const sources=['regular-manager-hires','regular-week-publication','regular-week-native-authority',
  'regular-week-continuation','regular-week-native-writer'].map(n=>read('proposals/'+n+'.review.sql'));
 sources.push(read('supabase/migrations/20261031125902_approved_manual_native_operations.sql'));
 // Limited to these reviewed statements. No untrusted SQL or database.
 const sql=sources.join('\n').replace(/--[^\n]*/g,'');
 for(const table of tables){
  const name=table.schema_name+'.'+table.table_name;
  const start='CREATE TABLE '+name+'(';
  assert.equal(sql.split(start).length,2);
  const body=sql.split(start)[1].split(';')[0];
  const extra=sql.split('ALTER TABLE '+name).slice(1).map(s=>s.split(';')[0]).join('\n');
  const fields=[...body.matchAll(/(?:^|,)\s*(\w+)\s+(uuid|text|date\[\]|date|jsonb|xid8|bigint|timestamptz)(?=\s|,|\))/g),
   ...extra.matchAll(/ADD COLUMN (\w+) (uuid|text|xid8)(?=\s|,|$)/g)];
  assert.deepEqual(table.columns.map(c=>[c.name,c.data_type]),fields.map(([,n,t])=>[n,t==='timestamptz'?'timestamp with time zone':t]),name);
  assert.deepEqual(table.primary_key,(body.match(/(\w+) uuid PRIMARY KEY/)?.[1]??body.match(/PRIMARY KEY\(([^)]+)\)/)[1]).split(','));
 }
});
function fixture(covered=structuredClone(tables),count='2'){
 const catalog=schemas.map(schema_name=>({schema_name,table_name:'baseline',columns:[{name:'id',data_type:'uuid',identity:'',generated:''}],
  primary_key:['id'],row_count:'1',data_file:'database/'+schema_name+'.baseline.jsonl'}));
 for(const table of covered)catalog.push({...table,row_count:count});
 const namespaces=schemas.map(schema_name=>({schema_name,usage_allowed:true}));
 const privateRelations=catalog.filter(t=>t.schema_name.startsWith('custodial_')).map(({schema_name,table_name})=>({
  schema_name,table_name,relation_kind:'r',is_partition:false,select_allowed:true}));
 const checksumPaths=new Set(catalog.map(t=>t.data_file));
 const summary={format:'memphis-zoo-disaster-recovery.v4',backed_up_schemas:schemas,
  table_count:catalog.length,database_row_count:catalog.reduce((n,t)=>n+Number(t.row_count),0)};
 return {namespaces,privateRelations,checksumPaths,summary,catalog};
}
test('populated and empty DATA members are required without claiming row or archive proof',()=>{
 for(const n of ['0','2'])assert.deepEqual(compare(fixture(structuredClone(tables),n)),{
  checkedTables:7,checkedColumns:82,metadataOnly:true,executionAuthorized:false,recoveryBound:false,rowsVerified:false});
});
test('even a mutually consistent census, catalog and file omission refuses',()=>{
 for(const table of tables)assert.throws(()=>compare(fixture(tables.filter(t=>t!==table))),/Missing or changed/);
});
test('preserve frame key order, xid8, appended binding, original delivery fields, type and physical order',()=>{
 for(const mutate of [
  t=>t[4].primary_key.reverse(),t=>t[4].columns.at(-1).data_type='bigint',t=>t[6].columns.pop(),
  t=>t[6].columns.splice(9,1),t=>t[0].columns.reverse(),t=>t[5].columns[2].identity='d',
  t=>t[2].data_encoding='postgres-json-text-line.v1',
 ]){
  const altered=structuredClone(tables);mutate(altered);
  assert.throws(()=>compare(fixture(altered)),/Missing or changed/);
 }
});
test('production scope and archive checks still refuse denied access, missing files, duplicate rows or count drift',()=>{
 for(const mutate of [
  x=>x.namespaces.find(t=>t.schema_name==='custodial_coverall').usage_allowed=false,
  x=>x.privateRelations.at(-1).select_allowed=false,x=>x.checksumPaths.delete(tables[4].data_file),
  x=>x.catalog.push(x.catalog[0]),x=>x.summary.database_row_count++,
  x=>x.summary.backed_up_schemas=schemas.slice(0,-1),
 ]){
  const input=fixture();mutate(input);assert.throws(()=>compare(input));
 }
});
